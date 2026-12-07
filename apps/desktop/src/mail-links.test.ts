import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { LinkReceiver, linkTarget, receiveLinks } from "./mail-links";

const LINK = "terno://message/caf3x%2B9%40mail.gmail.com";

describe("links reaching main (plan 201)", () => {
  it("a link that launches Terno waits for a window, then opens; later ones open at once", () => {
    const opened: string[] = [];
    const app = new EventEmitter();
    const r = new LinkReceiver((t) => opened.push(t.kind === "link" ? t.id : JSON.stringify(t)));
    receiveLinks(app, ["/Applications/Terno.app/Contents/MacOS/Terno"], r);
    let prevented = false;
    app.emit("open-url", { preventDefault: () => (prevented = true) }, LINK);
    expect(prevented).toBe(true);
    expect(opened).toEqual([]);
    // plan 226: while one waits, the launch doesn't offer the move (its relaunch would drop the link)
    expect(r.holding).toBe(true);
    r.ready();
    expect(r.holding).toBe(false);
    expect(opened).toEqual(["caf3x+9@mail.gmail.com"]);
    app.emit("open-url", { preventDefault() {} }, "terno://message/second%40x");
    expect(opened).toEqual(["caf3x+9@mail.gmail.com", "second@x"]);
  });

  it("takes a link from a cold start's arguments and a second launch's; the newest held one wins", () => {
    const opened: string[] = [];
    const r = new LinkReceiver((t) => opened.push(t.kind === "link" ? t.id : JSON.stringify(t)));
    receiveLinks(new EventEmitter(), ["electron", "dist/main.cjs", "--demo", LINK], r);
    r.argv(["terno", "terno://message/newer%40x"]);
    r.ready();
    expect(opened).toEqual(["newer@x"]);
    r.argv(["terno", "--flag", "terno://message/third%40x", "terno://message/fourth%40x"]);
    expect(opened).toEqual(["newer@x", "third@x"]);
  });

  it("ignores anything that isn't a link to a message", () => {
    const opened: string[] = [];
    const r = new LinkReceiver((t) => opened.push(t.kind === "link" ? t.id : JSON.stringify(t)));
    r.ready();
    const app = new EventEmitter();
    receiveLinks(app, ["https://example.com", "terno://settings"], r);
    app.emit("open-url", { preventDefault() {} }, "terno://message/a/b");
    app.emit("open-url", { preventDefault() {} }, "javascript:alert(1)");
    r.url(42);
    expect(opened).toEqual([]);
  });

  it("plan 343: Pro's link, exactly, is held and opened like a link; anything longer or else is ignored", () => {
    for (const url of ["terno://pro", "TERNO://PRO/", "Terno://Pro"]) expect(linkTarget(url)).toEqual({ kind: "pro" });
    for (const url of ["terno://pro/x", "terno://pros", "terno://pro?x=1", "terno://pro#x", "terno://pro//", "terno:pro", " terno://pro", "https://pro"]) expect(linkTarget(url)).toBeNull();
    const opened: string[] = [];
    const r = new LinkReceiver((t) => opened.push(t.kind));
    const app = new EventEmitter();
    receiveLinks(app, ["/Applications/Terno.app/Contents/MacOS/Terno", "terno://pro"], r);
    expect(r.holding).toBe(true);
    r.ready();
    expect(opened).toEqual(["pro"]);
    app.emit("open-url", { preventDefault() {} }, "terno://pro/");
    expect(opened).toEqual(["pro", "pro"]);
  });

  it("plan 313: a mailto is read here, held and opened like a link, and the newest of either kind wins", () => {
    const opened: string[] = [];
    const r = new LinkReceiver((t) => opened.push(t.kind === "link" ? `link:${t.id}` : t.kind === "mailto" ? `mailto:${t.draft?.to ?? "unreadable"}` : t.kind));
    const app = new EventEmitter();
    receiveLinks(app, ["/Applications/Terno.app/Contents/MacOS/Terno", "mailto:cold@x.example"], r);
    app.emit("open-url", { preventDefault() {} }, LINK);
    app.emit("open-url", { preventDefault() {} }, "mailto:ana@x.example?subject=Hi");
    r.ready();
    expect(opened).toEqual(["mailto:ana@x.example"]);
    expect(r.argv(["terno", "--flag", "MAILTO:bo@x.example"])).toBe(true);
    expect(r.argv(["terno", "--flag"])).toBe(false);
    // raw control characters aren't a mailto at all; a broken escape is one Terno says it couldn't read
    app.emit("open-url", { preventDefault() {} }, "mailto:a@x.example\nbcc:b@x.example");
    app.emit("open-url", { preventDefault() {} }, "mailto:a@x.example?subject=%E0%A4%A");
    expect(opened).toEqual(["mailto:ana@x.example", "mailto:bo@x.example", "mailto:unreadable"]);
  });

  it("plan 313: the fields main sends", () => {
    expect(linkTarget("mailto:a@x.example?cc=b@x.example&subject=Hi&body=Line%0D%0Atwo")).toEqual({ kind: "mailto", draft: { to: "a@x.example", cc: "b@x.example", bcc: "", subject: "Hi", body: "Line\ntwo" } });
    expect(linkTarget("terno://message/a%40b")).toEqual({ kind: "link", id: "a@b" });
    expect(linkTarget("https://x.example")).toBeNull();
  });
});
