import { describe, expect, it } from "vitest";
import { MAX_RECIPIENTS } from "./address";
import { MAILTO_BODY_MAX, MAILTO_URI_MAX } from "./mail-link";
import { mailtoDraft, mailtoLink } from "./mailto";

/** Plan 284: a mailto link as the reader's menu writes to it. Plan 96's defaults are `unsubscribe.test.ts`'s. */
describe("mailtoLink", () => {
  it("is one address, with the subject and body it gives and nothing where it gives none", () => {
    expect(mailtoLink("mailto:casasupport@tacsecurity.example")).toEqual({ to: "casasupport@tacsecurity.example", subject: "", body: "" });
    expect(mailtoLink("MAILTO:Ana%40x.example?Subject=Hola%20Ana&body=1%2B1")).toEqual({ to: "Ana@x.example", subject: "Hola Ana", body: "1+1" });
  });

  it("is nobody it can't write to alone: several, none, someone else in a to field, a broken escape", () => {
    for (const uri of ["mailto:a@x.example,b@x.example", "mailto:", "mailto:?subject=hi", "mailto:a@x.example?to=b@x.example", "mailto:not-an-address", "mailto:a@x.example?subject=%E0%A4%A", "https://x.example"]) expect(mailtoLink(uri)).toBeNull();
  });

  it("leaves a fragment out, and reads an encoded # as one", () => {
    expect(mailtoLink("mailto:a@x.example?subject=Hello#footer")!.subject).toBe("Hello");
    expect(mailtoLink("mailto:a@x.example#footer")!.to).toBe("a@x.example");
    expect(mailtoLink("mailto:a@x.example?subject=Order%20%2342")!.subject).toBe("Order #42");
  });
});

describe("mailtoDraft (plan 313)", () => {
  it("reads To (before ? and every to=), Cc, Bcc, the first subject and body", () => {
    expect(mailtoDraft("MAILTO:ana@x.example,bo%40y.example?to=cy@z.example&CC=dee@x.example&bcc=eve@x.example&subject=Hi%20all&body=One%0D%0ATwo&subject=later")).toEqual({
      to: "ana@x.example, bo@y.example, cy@z.example",
      cc: "dee@x.example",
      bcc: "eve@x.example",
      subject: "Hi all",
      body: "One\nTwo",
    });
  });

  it("keeps a name with a comma whole, a plus a plus, and an unfinished entry as if typed", () => {
    const d = mailtoDraft(`mailto:${encodeURIComponent('"Pérez, Luis" <l@y.example>')}?cc=a+tag@x.example,bob`)!;
    expect(d.to).toBe('"Pérez, Luis" <l@y.example>');
    expect(d.cc).toBe("a+tag@x.example, bob");
  });

  it("is an empty message for a bare mailto:, and leaves a fragment out", () => {
    expect(mailtoDraft("mailto:")).toEqual({ to: "", cc: "", bcc: "", subject: "", body: "" });
    expect(mailtoDraft("mailto:a@x.example?subject=Order%20%2342#footer")!.subject).toBe("Order #42");
  });

  it("never takes a file, a sender, a thread or a header smuggled through a line break", () => {
    const d = mailtoDraft("mailto:a@x.example?attachment=%2Fetc%2Fpasswd&from=boss@x.example&in-reply-to=%3Cx%40y%3E&subject=Hi%0D%0ABcc:%20spy@x.example")!;
    expect(d).toEqual({ to: "a@x.example", cc: "", bcc: "", subject: "Hi Bcc: spy@x.example", body: "" });
    expect(mailtoDraft("mailto:a@x.example%0D%0Abcc:spy@x.example")!.bcc).toBe("");
  });

  it("takes a draft's bounds whole, and is null past them rather than leave anyone out", () => {
    const people = (n: number) => Array.from({ length: n }, (_, i) => `p${i}@x.example`).join(",");
    expect(mailtoDraft(`mailto:${people(MAX_RECIPIENTS)}?subject=${"s".repeat(998)}&body=${"b".repeat(MAILTO_BODY_MAX)}`)!.to.split(", ")).toHaveLength(MAX_RECIPIENTS);
    for (const uri of [
      `mailto:${people(MAX_RECIPIENTS + 1)}`,
      `mailto:?cc=${people(MAX_RECIPIENTS + 1)}`,
      `mailto:${encodeURIComponent(`"${"n".repeat(301)}" <a@x.example>`)}`,
      `mailto:${"l".repeat(321)}`,
      `mailto:a@x.example?subject=${"s".repeat(999)}`,
      `mailto:a@x.example?body=${"b".repeat(MAILTO_BODY_MAX + 1)}`,
      // a hostile list is refused before it's read (main reads it)
      `mailto:${"a,".repeat(300_000)}`,
    ]) expect(mailtoDraft(uri), uri.slice(0, 40)).toBeNull();
  });

  it("is null for another scheme, a broken escape, raw control characters or past the bound", () => {
    for (const uri of ["https://x.example", "terno://message/a%40b", "mailto:a@x.example?subject=%E0%A4%A", "mailto:a@x.example\n", `mailto:a@x.example?body=${"b".repeat(MAILTO_URI_MAX)}`]) expect(mailtoDraft(uri)).toBeNull();
  });
});
