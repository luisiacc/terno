import { signatureImages, type Account, type Signature } from "@terno/core";
import { describe, expect, it } from "vitest";
import { toEmailHtml, parseHtml, schema, signatureText } from "@terno/richtext";
import { JSDOM } from "jsdom";
import { chooseSignature, editableAsText, keptHtml, pictureHtml, picturesIn, pictureWidth, plainSignatureHtml, resolveSignature, roomForPicture, textAndPictures, textAndPicturesHtml } from "./signature-choice";

const sig = (id: string, html: string, text = "Luis"): Signature => ({ id, name: id, html, text, createdAt: 1, updatedAt: 1 });
const account = { id: 1, signatureNew: "g_work00000001", signatureReply: null } as unknown as Account;

it("a choice resolves to that signature, none, or the account's default", () => {
  const list = [sig("g_work00000001", "<div>Work</div>", "Work"), sig("g_home00000001", "<div>Home</div>", "Home")];
  expect(resolveSignature({ accountId: 1, mode: "new" }, [account], list)?.text).toBe("Work");
  expect(resolveSignature({ accountId: 1, mode: "reply" }, [account], list)).toBeNull();
  expect(resolveSignature({ accountId: 1, mode: "reply", signature: { id: "g_home00000001" } }, [account], list)?.text).toBe("Home");
  expect(resolveSignature({ accountId: 1, mode: "new", signature: { id: null } }, [account], list)).toBeNull();
});

it("choosing another signature drops the pictures the last one made the draft's files of", () => {
  const hash = "a".repeat(32);
  const pictured = sig("g_logo00000001", `<div><img src="cid:terno-sig-${hash}@terno"></div>`);
  const files = [{ assetId: "x", filename: "sig.png", mime: "image/png", size: 1, contentId: `terno-sig-${hash}@terno` }, { assetId: "y", filename: "a.pdf", mime: "application/pdf", size: 1 }];
  const out = chooseSignature({ accountId: 1, mode: "new", attachments: files }, null, [account], [pictured]);
  expect(out).toEqual({ signature: { id: null }, attachments: [files[1]] });
  expect(chooseSignature({ accountId: 1, mode: "new", attachments: [files[1]!] }, null, [account], [pictured])).toEqual({ signature: { id: null } });
});

it("the phone edits a signature as text only when nothing would be lost", () => {
  expect(editableAsText(sig("a", ""))).toBe(true);
  expect(editableAsText(sig("a", plainSignatureHtml("Luis\n\nAcme")))).toBe(true);
  expect(editableAsText(sig("a", "<p>Luis<br>Acme</p>"))).toBe(true);
  expect(editableAsText(sig("a", "<div><b>Luis</b></div>"))).toBe(false);
  expect(editableAsText(sig("a", '<div><a href="https://acme.test">Acme</a></div>'))).toBe(false);
  // the editor's own links: an address, a site
  expect(editableAsText(sig("a", '<div>Luis · <a href="mailto:luis@acme.test">luis@acme.test</a></div><div><a href="https://www.acme.test">www.acme.test</a></div>'))).toBe(true);
  expect(editableAsText(sig("a", "<blockquote>Luis</blockquote>"))).toBe(false);
  expect(editableAsText(sig("a", '<div style="color:red">Luis</div>'))).toBe(false);
  expect(editableAsText(sig("a", '<div><img src="cid:x"></div>'))).toBe(false);
});

it("plain text becomes the composer's lines, and nothing for nothing", () => {
  expect(plainSignatureHtml("Luis\n\nAcme <CEO>")).toBe("<div>Luis</div><div><br></div><div>Acme &lt;CEO&gt;</div>");
  expect(plainSignatureHtml("> quoted")).toBe("<div>&gt; quoted</div>");
  expect(plainSignatureHtml("Mail luis@acme.test or www.acme.test")).toBe('<div>Mail <a href="mailto:luis@acme.test">luis@acme.test</a> or <a href="https://www.acme.test">www.acme.test</a></div>');
  expect(editableAsText({ html: plainSignatureHtml("Mail luis@acme.test or www.acme.test") })).toBe(true);
  expect(plainSignatureHtml("  \n")).toBe("");
});

it("keeps the HTML it was opened with until its text is edited: a new name never loses formatting (Astra's review, 1)", () => {
  const opened = { text: "Ana\nCEO", html: '<div><b>Ana</b></div><div><img src="cid:logo"></div>' };
  expect(keptHtml("Ana\nCEO", opened)).toBe(opened.html);
  expect(keptHtml("Ana\nCTO", opened)).toBe(plainSignatureHtml("Ana\nCTO"));
  expect(keptHtml("Ana", null)).toBe(plainSignatureHtml("Ana"));
});

describe("plan 385 §5: a signature as text and pictures", () => {
  const a = "a".repeat(32), b = "b".repeat(32);
  const dom = new JSDOM("").window.document.implementation;

  it("writes a picture exactly as the desktop's editor does, so the two round-trip", () => {
    // the desktop's editor: a paragraph holding one image node, 240 wide when larger
    const doc = schema.node("doc", null, [schema.node("paragraph", null, [schema.text("Ana")]), schema.node("paragraph", null, [schema.nodes.image!.create({ cid: `terno-sig-${a}@terno`, alt: "", width: 240 })])]);
    const desktop = toEmailHtml(doc);
    const phone = textAndPicturesHtml({ text: "Ana", pictures: [{ hash: a, width: pictureWidth(800) }] }, null);
    expect(phone).toBe(desktop);
    // and read back by the desktop: its text leaves the logo's line out
    const back = parseHtml(phone, dom);
    expect(toEmailHtml(back)).toBe(phone);
    expect(signatureText(back)).toBe("Ana");
    expect(pictureWidth(240)).toBeNull();
  });

  it("is text in plain lines with pictures alone on the lines under it; anything else is the desktop's", () => {
    const html = plainSignatureHtml("Ana\nAcme") + pictureHtml({ hash: a, width: 240 }) + pictureHtml({ hash: b, width: null });
    expect(textAndPictures({ html, text: "Ana\nAcme" })).toEqual({ text: "Ana\nAcme", pictures: [{ hash: a, width: 240 }, { hash: b, width: null }] });
    expect(textAndPictures({ html: pictureHtml({ hash: a, width: null }), text: "" })).toEqual({ text: "", pictures: [{ hash: a, width: null }] });
    expect(textAndPictures({ html: "", text: "" })).toEqual({ text: "", pictures: [] });
    // a picture above the text, beside it, linked, or with words of its own
    expect(textAndPictures({ html: pictureHtml({ hash: a, width: null }) + "<div>Ana</div>", text: "Ana" })).toBeNull();
    expect(textAndPictures({ html: `<div>Ana<img src="cid:terno-sig-${a}@terno" alt="" style="max-width:100%;height:auto"></div>`, text: "Ana" })).toBeNull();
    expect(textAndPictures({ html: `<div><a href="https://acme.test"><img src="cid:terno-sig-${a}@terno" alt="" style="max-width:100%;height:auto"></a></div>`, text: "" })).toBeNull();
    expect(textAndPictures({ html: `<div><img src="cid:terno-sig-${a}@terno" alt="Acme" style="max-width:100%;height:auto"></div>`, text: "Acme" })).toBeNull();
    expect(textAndPictures({ html: "<div><b>Ana</b></div>" + pictureHtml({ hash: a, width: null }), text: "Ana" })).toBeNull();
  });

  it("an edit keeps what it doesn't touch: new text keeps the pictures, a new picture keeps the text's lines as they were", () => {
    const html = "<p>Ana</p>" + pictureHtml({ hash: a, width: 240 });
    const opened = { text: "Ana", html };
    // nothing changed: as it was, to the byte
    expect(textAndPicturesHtml({ text: "Ana", pictures: [{ hash: a, width: 240 }] }, opened)).toBe(html);
    expect(textAndPicturesHtml({ text: "Ana R", pictures: [{ hash: a, width: 240 }] }, opened)).toBe(plainSignatureHtml("Ana R") + pictureHtml({ hash: a, width: 240 }));
    expect(textAndPicturesHtml({ text: "Ana", pictures: [{ hash: a, width: 240 }, { hash: b, width: null }] }, opened)).toBe("<p>Ana</p>" + pictureHtml({ hash: a, width: 240 }) + pictureHtml({ hash: b, width: null }));
    expect(textAndPicturesHtml({ text: "Ana", pictures: [] }, opened)).toBe("<p>Ana</p>");
  });

  it("a desktop signature with formatting, renamed, keeps its HTML (Astra's review of plan 385, 2)", () => {
    const rich = `<div><b>Ana</b></div><div><a href="https://acme.test"><img src="cid:terno-sig-${a}@terno" alt="" width="120" style="max-width:100%;height:auto"></a></div>`;
    expect(textAndPicturesHtml({ text: "Ana", pictures: [] }, { text: "Ana", html: rich })).toBe(rich);
    // the pictures any signature shows, with their widths, for its thumbnails
    expect(picturesIn(rich)).toEqual([{ hash: a, width: 120 }]);
    // a logo shown twice shows twice, as the reader sees it (Astra's code review of plan 385 §5, 7); it's one picture to send
    const twice = `<img src="cid:terno-sig-${a}@terno"><img src='cid:terno-sig-${b}@terno' width=60><img src="cid:terno-sig-${a}@terno">`;
    expect(picturesIn(twice)).toEqual([{ hash: a, width: null }, { hash: b, width: 60 }, { hash: a, width: null }]);
    expect(signatureImages(twice)).toEqual([a, b]);
  });

  it("holds six different pictures; the same one again counts once", () => {
    const six = ["1", "2", "3", "4", "5", "6"].map((c) => ({ hash: c.repeat(32), width: null }));
    expect(roomForPicture(six.slice(0, 5))).toBe(true);
    expect(roomForPicture(six)).toBe(false);
    expect(roomForPicture(six, "1".repeat(32))).toBe(true);
    expect(roomForPicture([...six.slice(0, 5), six[0]!])).toBe(true);
  });
});
