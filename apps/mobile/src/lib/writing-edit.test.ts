import type { Signature, Snippet } from "@terno/core";
import { pictureHtml, plainSignatureHtml } from "@terno/client/signature-choice";
import { expect, it } from "vitest";
import { notStored, signatureEdit, snippetEdit } from "./writing-edit";

const rich = '<div><b>Ana Ruiz</b></div><div><img src="cid:terno-sig-0123456789abcdef0123456789abcdef@terno"></div>';

it("renaming a signature keeps the formatting and pictures it was made with (Astra's review, 1)", () => {
  const sig = { id: "g_abcdefgh", name: "Work", text: "Ana Ruiz", html: rich, createdAt: 1, updatedAt: 1 } as Signature;
  const renamed = signatureEdit.fields({ ...signatureEdit.view(sig), name: "Office" });
  expect(renamed).toEqual({ name: "Office", text: "Ana Ruiz", html: rich });
  // its text edited: the HTML is the text's
  expect(signatureEdit.fields({ ...signatureEdit.view(sig), text: "Ana" }).html).toBe(plainSignatureHtml("Ana"));
  // a new one
  expect(signatureEdit.fields({ ...signatureEdit.empty, text: "Hi" }).html).toBe(plainSignatureHtml("Hi"));
});

it("renaming a snippet, or changing what else it fills, keeps its formatting (Astra's review, 1)", () => {
  const html = "<p><em>Thanks</em> for writing</p>";
  const snip = { id: "s_abcdefgh", name: "Thanks", bodyText: "Thanks for writing", bodyHtml: html, subject: "", to: "", cc: "", bcc: "", createdAt: 1, updatedAt: 1 } as Snippet;
  expect(snippetEdit.fields({ ...snippetEdit.view(snip), name: "Thank you", subject: "Re" })).toEqual({ name: "Thank you", bodyText: "Thanks for writing", bodyHtml: html, subject: "Re", to: "", cc: "", bcc: "" });
  expect(snippetEdit.fields({ ...snippetEdit.view(snip), bodyText: "Thanks!" }).bodyHtml).toBe(plainSignatureHtml("Thanks!"));
});

it("lists a new item whose first save failed under its id, beside the stored ones (Astra's review, 6)", () => {
  const unsaved = { s_new: { name: "Intro" }, s_old: { name: "Kept" } };
  expect(notStored([{ id: "s_old" }], unsaved)).toEqual([{ id: "s_new", name: "Intro" }]);
  expect(notStored(null, unsaved)).toEqual([]);
});

it("plan 385 §5: a phone signature's text edited keeps its pictures; a picture added keeps its text (Astra's review, 2)", () => {
  const logo = pictureHtml({ hash: "0123456789abcdef0123456789abcdef", width: 240 });
  const sig = { id: "g_abcdefgh", name: "Work", text: "Ana", html: plainSignatureHtml("Ana") + logo, createdAt: 1, updatedAt: 1 } as Signature;
  const view = signatureEdit.view(sig);
  expect(view.pictures).toEqual([{ hash: "0123456789abcdef0123456789abcdef", width: 240 }]);
  expect(signatureEdit.fields({ ...view, text: "Ana Ruiz" })).toEqual({ name: "Work", text: "Ana Ruiz", html: plainSignatureHtml("Ana Ruiz") + logo });
  const two = { hash: "f".repeat(32), width: null };
  expect(signatureEdit.fields({ ...view, pictures: [...view.pictures, two] }).html).toBe(sig.html + pictureHtml(two));
  // a desktop signature with formatting has none to edit here, and keeps its own
  expect(signatureEdit.view({ ...sig, html: rich }).pictures).toEqual([]);
});
