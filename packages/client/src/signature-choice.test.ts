import type { Account, Signature } from "@terno/core";
import { expect, it } from "vitest";
import { chooseSignature, editableAsText, keptHtml, plainSignatureHtml, resolveSignature } from "./signature-choice";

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
