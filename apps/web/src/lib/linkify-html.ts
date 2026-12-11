/**
 * Plan 394: a URL or an address written as text in HTML mail is a link, as it is in plain-text mail. Done once per mail,
 * in the prepare pass (cached with it): a walk over its text nodes, each looked at only when it could hold one.
 */
import { linksIn } from "@terno/richtext";
import { linkHref } from "./text-links";

/** Text that isn't linked: a link's own, a stylesheet's or a script's, a title's, a form control's. */
const SKIP = "a, style, script, noscript, template, title, textarea, button, select, option";
/** What ends a line as drawn: a link never runs across it. */
const BREAKS = new Set(["BR", "P", "DIV", "LI", "TD", "TH", "TR", "TABLE", "BLOCKQUOTE", "H1", "H2", "H3", "H4", "H5", "H6", "HR", "PRE", "UL", "OL", "IMG"]);
/** A character that would carry a URL on past a node's edge ("https://x.com/<b>reset</b>"): its link would be cut short. */
const GOES_ON = /[\p{L}\p{N}/?#=&%_~+@-]/u;
const MAY_HOLD = /:\/\/|www\.|@/i;

/** The first character drawn after `node` (or before it), on its line: null at a break or the root's edge. */
function beside(root: Node, node: Node, after: boolean): string | null {
  const walker = root.ownerDocument!.createTreeWalker(root, 0x5 /* elements and text */);
  walker.currentNode = node;
  // after: skip the node's own subtree (a text node has none); before: previousNode walks back through earlier ones
  for (let n = after ? walker.nextNode() : walker.previousNode(); n; n = after ? walker.nextNode() : walker.previousNode()) {
    if (n.nodeType === 1) {
      if (BREAKS.has(n.nodeName)) return null;
      continue;
    }
    const v = n.nodeValue!;
    if (v) return after ? v[0]! : v[v.length - 1]!;
  }
  return null;
}

export function linkifyHtml(root: HTMLElement): void {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 0x4 /* text */);
  const candidates: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) if (MAY_HOLD.test(n.nodeValue!) && !n.parentElement?.closest(SKIP)) candidates.push(n as Text);
  for (const node of candidates) {
    const text = node.nodeValue!;
    const links = linksIn(text).filter((l) => {
      // a link that a neighbouring element's text carries on, before or after, isn't the whole of it: left as text
      if (l.end === text.length && GOES_ON.test(beside(root, node, true) ?? " ")) return false;
      if (l.start === 0 && GOES_ON.test(beside(root, node, false) ?? " ")) return false;
      return true;
    });
    if (!links.length) continue;
    const parts = doc.createDocumentFragment();
    let at = 0;
    for (const l of links) {
      if (l.start > at) parts.append(text.slice(at, l.start));
      const a = doc.createElement("a");
      a.setAttribute("href", linkHref(text, l));
      a.textContent = text.slice(l.start, l.end);
      parts.append(a);
      at = l.end;
    }
    if (at < text.length) parts.append(text.slice(at));
    node.replaceWith(parts);
  }
}
