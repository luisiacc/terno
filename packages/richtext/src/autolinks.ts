import { Fragment, Slice, type Mark, type Node as PMNode } from "prosemirror-model";
import { linksIn, spelledHref } from "./links";
import { schema } from "./schema";

/**
 * What a sent mail writes for autolinks (plan 39): the href each one's text
 * spells, and plain text for one that spells nothing. The editor keeps them
 * so as the text changes; this makes a stale href impossible in what is sent
 * whatever state a document is in. A textblock without a stale autolink is
 * returned as it is (one pass over its children).
 */
export function spelledLinks(block: PMNode): PMNode {
  const count = block.childCount;
  // runs of children carrying the same autolink
  let fixes: { from: number; to: number; mark: Mark; href: string | null }[] | null = null;
  for (let i = 0; i < count; ) {
    const mark = autoLink(block.child(i));
    if (!mark) {
      i++;
      continue;
    }
    let text = "";
    let j = i;
    for (; j < count && autoLink(block.child(j))?.eq(mark); j++) {
      const child = block.child(j);
      text += child.isText ? child.text! : "￼";
    }
    const href = spelledHref(text);
    if (href !== mark.attrs.href) (fixes ??= []).push({ from: i, to: j, mark, href });
    i = j;
  }
  if (!fixes) return block;
  const children: PMNode[] = [];
  for (let i = 0, f = 0; i < count; i++) {
    const child = block.child(i);
    while (f < fixes.length && fixes[f]!.to <= i) f++;
    const fix = fixes[f];
    if (!fix || i < fix.from) {
      children.push(child);
      continue;
    }
    const marks = fix.mark.removeFromSet(child.marks);
    children.push(child.mark(fix.href ? schema.marks.link.create({ href: fix.href, auto: true }).addToSet(marks) : marks));
  }
  return block.copy(Fragment.fromArray(children));
}

/** A line of plain text as inline content, each link in it an autolink (plan 499): `marks` on all of it; none added to a link's or fixed-width text. */
export function linkedText(text: string, marks: readonly Mark[] = []): PMNode[] {
  if (!text) return [];
  const found = marks.some(keepsText) ? [] : linksIn(text);
  const out: PMNode[] = [];
  let at = 0;
  for (const f of found) {
    if (f.start > at) out.push(schema.text(text.slice(at, f.start), marks));
    out.push(schema.text(text.slice(f.start, f.end), schema.marks.link.create({ href: f.href, auto: true }).addToSet(marks)));
    at = f.end;
  }
  if (at < text.length) out.push(schema.text(text.slice(at), marks));
  return out;
}

/**
 * The bare URLs in content made elsewhere (a pasted HTML) as autolinks (plan 499). Each line is read as one text, so a URL
 * partly in bold is one link; links already there and fixed-width text stay as they are and end a URL beside them. The
 * same fragment when there is nothing to link.
 */
export function linkBareUrls(fragment: Fragment): Fragment {
  return mapLines(fragment, linkLine);
}

function linkLine(content: Fragment): Fragment {
  let text = "";
  content.forEach((child) => void (text += child.isText && !child.marks.some(keepsText) ? child.text! : "￼".repeat(child.nodeSize)));
  const found = linksIn(text);
  if (!found.length) return content;
  const out: PMNode[] = [];
  let f = 0;
  content.forEach((child, start) => {
    const end = start + child.nodeSize;
    for (let pos = start; pos < end; ) {
      while (f < found.length && found[f]!.end <= pos) f++;
      const link = found[f];
      const inside = link !== undefined && link.start <= pos;
      const cut = Math.min(end, inside ? link.end : link ? link.start : end);
      const part = pos === start && cut === end ? child : child.cut(pos - start, cut - start);
      out.push(inside ? part.mark(schema.marks.link.create({ href: link.href, auto: true }).addToSet(part.marks)) : part);
      pos = cut;
    }
  });
  return Fragment.fromArray(out);
}

/** A copied slice with spelledLinks on every line in it: a part of "https://santo.com" copied never carries santo.com to another app. */
export function spelledSlice(slice: Slice): Slice {
  const content = spelledFragment(slice.content);
  return content === slice.content ? slice : new Slice(content, slice.openStart, slice.openEnd);
}

const spelledFragment = (fragment: Fragment): Fragment => mapLines(fragment, (line) => spelledLinks(schema.nodes.paragraph.create(null, line)).content);

/** Every line's inline content through `line`, the same nodes and fragment where it changes nothing. */
function mapLines(fragment: Fragment, line: (content: Fragment) => Fragment): Fragment {
  // inline content at the top (a slice inside one line): read as one line
  if (fragment.firstChild?.isInline) return line(fragment);
  let changed = false;
  const children: PMNode[] = [];
  fragment.forEach((node) => {
    const content = node.isLeaf ? node.content : node.inlineContent ? line(node.content) : mapLines(node.content, line);
    if (content !== node.content) changed = true;
    children.push(content === node.content ? node : node.copy(content));
  });
  return changed ? Fragment.from(children) : fragment;
}

/** text no link is made in: a link's own, and fixed-width (the composer's code) */
const keepsText = (m: Mark) => m.type === schema.marks.link || (m.type === schema.marks.font && m.attrs.value === "mono");
const autoLink = (node: PMNode): Mark | undefined => node.marks.find((m) => m.type === schema.marks.link && m.attrs.auto === true);
