import { describe, expect, it } from "vitest";
import { readerKeys, routeEvidence, type RouteMessage } from "./routes";

const OWN = new Set(["nora@quill.dev"]);
const own = (k: string) => OWN.has(k);
const msg = (over: Partial<RouteMessage> = {}): RouteMessage => ({
  fromEmail: "marta@gmail.com", to: [{ email: "Support@Pricely.com" }], cc: [], listId: null, sent: false, draft: false, spam: false, trash: false, ...over,
});

describe("plan 484: the evidence a received message gives", () => {
  it("is the sole recipient and the sender's registrable domain", () => {
    expect(routeEvidence(msg({ fromEmail: "ana@mail.acme.co.uk" }), own, own)).toEqual({ address: "support@pricely.com", domain: "acme.co.uk" });
    // a plus tag is the same address
    expect(routeEvidence(msg({ to: [{ email: "support+billing@pricely.com" }] }), own, own)?.address).toBe("support@pricely.com");
  });

  it("is none for a list, a group, mail of yours, and what isn't received mail", () => {
    for (const over of [
      { listId: "news.acme.com" },
      { to: [{ email: "support@pricely.com" }, { email: "ops@pricely.com" }] },
      { to: [] },
      { sent: true }, { draft: true }, { spam: true }, { trash: true },
      // you in Cc: you're addressed, the To isn't a route of yours
      { cc: [{ email: "nora@quill.dev" }] },
      // you in To
      { to: [{ email: "nora@quill.dev" }] },
      // mail you sent from elsewhere to the address
      { fromEmail: "nora@quill.dev" },
      // to themselves
      { fromEmail: "support@pricely.com" },
      // a colleague writing to a group of their own organization
      { fromEmail: "ana@eu.pricely.com" },
    ] satisfies Partial<RouteMessage>[]) expect(routeEvidence(msg(over), own, own), JSON.stringify(over)).toBeNull();
  });

  it("is none for an address that already reaches you, or with one in Cc", () => {
    const reaches = (k: string) => own(k) || k === "support@pricely.com";
    expect(routeEvidence(msg(), reaches, own)).toBeNull();
    expect(routeEvidence(msg({ to: [{ email: "hello@pricely.com" }], cc: [{ email: "support@pricely.com" }] }), reaches, own)).toBeNull();
  });
});

describe("plan 484: the recipients a reading takes as the reader", () => {
  it("are the ones that reach you, in To and Cc, as keys", () => {
    const reaches = new Set(["nora@quill.dev", "support@pricely.com"]);
    expect(readerKeys([{ email: "Support+x@pricely.com" }, { email: "ana@acme.com" }], [{ email: "nora@quill.dev" }], reaches)).toEqual(["support@pricely.com", "nora@quill.dev"]);
    expect(readerKeys([{ email: "ana@acme.com" }], [], reaches)).toEqual([]);
  });
});
