// @vitest-environment jsdom
// TEMPORARY survey (not committed): which replies' history the reader fails to fold. Prints structure only.
import { readFileSync } from "node:fs";
import { it } from "vitest";
import DOMPurify from "dompurify";
import { mailDesign } from "~/lib/mail";
import { withoutTrailingQuote } from "~/lib/quote-html";

const FILE = process.env.SURVEY_FILE!;
const sig = (el: Element | null) => (el ? `${el.tagName.toLowerCase()}${el.id ? "#" + el.id : ""}${el.className && typeof el.className === "string" ? "." + el.className.trim().split(/\s+/).slice(0, 3).join(".") : ""}${el.getAttribute("type") ? `[type=${el.getAttribute("type")}]` : ""}` : "-");

it("survey", () => {
  const rows = JSON.parse(readFileSync(FILE, "utf8")) as { id: number; d: string; html: string }[];
  const purify = DOMPurify(window);
  const out: Record<string, string[]> = {};
  let folded = 0;
  for (const r of rows) {
    const body = purify.sanitize(r.html, { WHOLE_DOCUMENT: false, FORCE_BODY: true, FORBID_TAGS: ["link"], RETURN_DOM: true }) as HTMLElement;
    const clean = mailDesign(body.innerHTML).html;
    if (withoutTrailingQuote(clean) !== null) { folded++; if (process.env.ALL) console.log("folded", r.id); continue; }
    if (process.env.ALL) console.log("NOT folded", r.id);
    const doc = new DOMParser().parseFromString(`<!doctype html><body>${clean}`, "text/html").body;
    const text = doc.textContent ?? "";
    const attr = /(escribió|wrote|a écrit|schrieb):/i.test(text);
    const outlook = /(^|\n)\s*(From|De):\s.*\n?\s*(Sent|Enviado|Date|Fecha):/im.test(doc.innerText ?? text) || /(From|De):[^\n]{0,200}(Sent|Enviado|Date|Fecha):/.test(text);
    const orig = /-{2,}\s*(original message|mensaje original|forwarded message|mensaje reenviado)/i.test(text);
    if (!attr && !outlook && !orig) continue;
    const marker = /gmail_quote|blockquote|appendonsend|divRplyFwdMsg/i.test(clean);
    const quotes = [...doc.querySelectorAll(".gmail_quote_container, .gmail_quote, blockquote, #appendonsend, #divRplyFwdMsg, [id*=reference-message], .yahoo_quoted, .zmail_extra, [class*=quote], [id*=quote]")];
    // what follows the last quote-like element, in document order
    const last = quotes.at(-1) ?? null;
    let after = "";
    if (last) {
      const w = document.createTreeWalker(doc, 0x5);
      let past = false, n: Node | null;
      const tail: string[] = [];
      while ((n = w.nextNode())) {
        if (n === last) { past = true; continue; }
        if (!past || last.contains(n)) continue;
        if (n.nodeType === 3 && n.nodeValue!.trim()) tail.push(`text(${n.nodeValue!.trim().length}) in ${sig(n.parentElement)}`);
        else if (n.nodeType === 1 && (n as Element).tagName === "IMG") tail.push("img");
      }
      after = tail.slice(0, 4).join(" | ") + (tail.length > 4 ? ` …+${tail.length - 4}` : "");
    }
    // why stripTrailingQuote said no
    let why = "";
    {
      const all = [...doc.querySelectorAll(".gmail_quote_container, .gmail_quote, blockquote")].filter((el) => el.matches(".gmail_quote_container, .gmail_quote, [type=cite]") || /(escribió|wrote|a écrit|schrieb):\s*$/i.test(el.previousElementSibling?.textContent?.trim() ?? ""));
      const qs = all.filter((el) => !all.some((o) => o !== el && o.contains(el)));
      if (!qs.length) why = `noqualifying(prevSib=${sig(doc.querySelector("blockquote")?.previousElementSibling ?? null)} parent=${sig(doc.querySelector("blockquote")?.parentElement ?? null)} prevTextAttr=${/(wrote|escribió):\s*$/i.test((doc.querySelector("blockquote")?.previousSibling?.textContent ?? "").trim())})`;
      else {
        const says = (n: Node) => (n.nodeType === 3 ? Boolean(n.nodeValue!.trim()) : (n as Element).tagName === "IMG");
        const leaves: { node: Node; q: boolean }[] = [];
        const w = document.createTreeWalker(doc, 0x5);
        for (let n = w.nextNode(); n; n = w.nextNode()) if (says(n)) leaves.push({ node: n, q: qs.some((q) => q.contains(n)) });
        let i = leaves.length - 1; while (i >= 0 && leaves[i]!.q) i--;
        const before = leaves.slice(0, i + 1).filter((l) => l.q).length;
        why = i === leaves.length - 1 ? "notTrailing" : before ? `inline(${before} quoted leaves above, ${i + 1} total before tail)` : i < 0 ? "allQuote" : "bareForward?";
      }
    }
    const key = `${attr ? "attr" : ""}${outlook ? "+outlookhdr" : ""}${orig ? "+origline" : ""} marker=${marker}`;
    (out[key] ??= []).push(`#${r.id} why=${why} quotes=[${quotes.slice(-3).map(sig).join(", ")}] after=[${after}]`);
  }
  console.log(`rows=${rows.length} folded=${folded}`);
  for (const [k, v] of Object.entries(out)) { console.log(`\n== ${k}: ${v.length}`); for (const l of v.slice(0, 25)) console.log("  " + l); }
});
