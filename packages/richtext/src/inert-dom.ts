import { defaultTreeAdapter, html as spec, parseFragment, type DefaultTreeAdapterTypes as P } from "parse5";

/**
 * Plan 385 §5 (Astra's code review, 2): a small DOM with no browser behind it, so HTML can be read through the schema
 * where there's no `document` (the phone): `parseHtml(html, inertDom)`. It holds only what `cleanDom`, the schema's
 * parse rules and ProseMirror's parser use: a tree read by parse5 (the HTML standard's parser, as `innerHTML` reads it,
 * scripting off as in an inert document), nodes that move and go, attributes, an inline style read from its attribute,
 * simple selectors (a tag and attributes, in lists) and tree walks. Nothing in it loads, runs or lays out.
 */

const ELEMENT = 1;
const TEXT = 3;
const COMMENT = 8;
const DOCUMENT = 9;
const FRAGMENT = 11;
/** NodeFilter's bits */
const SHOW: Record<number, number> = { [ELEMENT]: 1, [TEXT]: 4, [COMMENT]: 128 };

const NONE: readonly InertNode[] = [];

abstract class InertNode {
  abstract readonly nodeType: number;
  abstract readonly nodeName: string;
  parentNode: InertParent | null = null;
  /** siblings as links: a long run of lines is walked and changed in constant time a step */
  previousSibling: InertNode | null = null;
  nextSibling: InertNode | null = null;

  constructor(readonly ownerDocument: InertDocument) {}

  get childNodes(): readonly InertNode[] {
    return NONE;
  }
  get firstChild(): InertNode | null {
    return null;
  }
  get lastChild(): InertNode | null {
    return null;
  }
  get isConnected(): boolean {
    let at = this.parentNode;
    while (at && at.nodeType !== DOCUMENT) at = at.parentNode;
    return this.nodeType === DOCUMENT || at !== null;
  }
  get nodeValue(): string | null {
    return null;
  }
  abstract get textContent(): string;

  remove(): void {
    this.parentNode?.removeChild(this);
  }

  replaceWith(...nodes: (InertNode | string)[]): void {
    const parent = this.parentNode;
    if (!parent) return;
    for (const n of nodes) if (n !== this) parent.insertBefore(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n, this);
    if (!nodes.includes(this)) this.remove();
  }
}

class InertCharacters extends InertNode {
  constructor(
    doc: InertDocument,
    readonly nodeType: typeof TEXT | typeof COMMENT,
    public data: string,
  ) {
    super(doc);
  }
  get nodeName(): string {
    return this.nodeType === TEXT ? "#text" : "#comment";
  }
  override get nodeValue(): string {
    return this.data;
  }
  get textContent(): string {
    return this.data;
  }
  set textContent(v: string) {
    this.data = v;
  }
}

abstract class InertParent extends InertNode {
  private first: InertNode | null = null;
  private last: InertNode | null = null;
  /** `childNodes` as an array, made again only after a change */
  private list: InertNode[] | null = null;

  override get firstChild(): InertNode | null {
    return this.first;
  }
  override get lastChild(): InertNode | null {
    return this.last;
  }
  override get childNodes(): readonly InertNode[] {
    if (!this.list) {
      this.list = [];
      for (let n = this.first; n; n = n.nextSibling) this.list.push(n);
    }
    return this.list;
  }
  get children(): InertElement[] {
    return this.childNodes.filter((k): k is InertElement => k.nodeType === ELEMENT);
  }

  get textContent(): string {
    let out = "";
    for (const n of descendants(this)) if (n.nodeType === TEXT) out += (n as InertCharacters).data;
    return out;
  }
  set textContent(v: string) {
    while (this.first) this.removeChild(this.first);
    if (v) this.appendChild(this.ownerDocument.createTextNode(v));
  }

  appendChild<N extends InertNode>(node: N): N {
    return this.insertBefore(node, null);
  }

  /** a fragment's nodes move in its place, as in a DOM */
  insertBefore<N extends InertNode>(node: N, before: InertNode | null): N {
    if (node.nodeType === FRAGMENT) {
      const fragment = node as unknown as InertFragment;
      while (fragment.first) this.insertBefore(fragment.first, before);
      return node;
    }
    if (before && before.parentNode !== this) throw new Error("Not a child of this node");
    if ((node as InertNode) === this || contains(node, this)) throw new Error("A node can't go inside itself");
    node.parentNode?.removeChild(node);
    const prev = before ? before.previousSibling : this.last;
    node.previousSibling = prev;
    node.nextSibling = before;
    if (prev) prev.nextSibling = node;
    else this.first = node;
    if (before) before.previousSibling = node;
    else this.last = node;
    node.parentNode = this;
    this.list = null;
    return node;
  }

  removeChild<N extends InertNode>(node: N): N {
    if (node.parentNode !== this) return node;
    if (node.previousSibling) node.previousSibling.nextSibling = node.nextSibling;
    else this.first = node.nextSibling;
    if (node.nextSibling) node.nextSibling.previousSibling = node.previousSibling;
    else this.last = node.previousSibling;
    node.parentNode = node.previousSibling = node.nextSibling = null;
    this.list = null;
    return node;
  }

  append(...nodes: (InertNode | string)[]): void {
    for (const n of nodes) this.appendChild(typeof n === "string" ? this.ownerDocument.createTextNode(n) : n);
  }

  querySelectorAll(selector: string): InertElement[] {
    const match = selectorOf(selector);
    const out: InertElement[] = [];
    for (const n of descendants(this)) if (n.nodeType === ELEMENT && match(n as InertElement)) out.push(n as InertElement);
    return out;
  }

  querySelector(selector: string): InertElement | null {
    return this.querySelectorAll(selector)[0] ?? null;
  }
}

class InertFragment extends InertParent {
  readonly nodeType = FRAGMENT;
  readonly nodeName = "#document-fragment";
}

interface Attr {
  name: string;
  value: string;
}

class InertElement extends InertParent {
  readonly nodeType = ELEMENT;
  readonly localName: string;
  attrs: Attr[] = [];
  private styleView: InertStyle | null = null;

  constructor(
    doc: InertDocument,
    name: string,
    readonly namespaceURI: string = spec.NS.HTML,
  ) {
    super(doc);
    this.localName = namespaceURI === spec.NS.HTML ? name.toLowerCase() : name;
  }

  get tagName(): string {
    return this.namespaceURI === spec.NS.HTML ? this.localName.toUpperCase() : this.localName;
  }
  get nodeName(): string {
    return this.tagName;
  }
  /** a copy: removing one while going through them is safe */
  get attributes(): Attr[] {
    return this.attrs.map((a) => ({ ...a }));
  }
  getAttribute(name: string): string | null {
    const n = name.toLowerCase();
    return this.attrs.find((a) => a.name === n)?.value ?? null;
  }
  hasAttribute(name: string): boolean {
    return this.getAttribute(name) !== null;
  }
  setAttribute(name: string, value: string): void {
    const n = name.toLowerCase();
    const at = this.attrs.find((a) => a.name === n);
    if (at) at.value = String(value);
    else this.attrs.push({ name: n, value: String(value) });
  }
  removeAttribute(name: string): void {
    const n = name.toLowerCase();
    this.attrs = this.attrs.filter((a) => a.name !== n);
  }
  get style(): InertStyle {
    return (this.styleView ??= new InertStyle(this));
  }
  matches(selector: string): boolean {
    return selectorOf(selector)(this);
  }
  /** read as a browser's innerHTML reads it, in this element's place */
  set innerHTML(html: string) {
    this.textContent = "";
    const context = defaultTreeAdapter.createElement(this.localName, spec.NS.HTML, []);
    const fragment = parseFragment(context, html, { scriptingEnabled: false });
    adopt(this, fragment);
  }
}

class InertDocument extends InertParent {
  readonly nodeType = DOCUMENT;
  readonly nodeName = "#document";
  readonly body: InertElement;

  constructor(readonly implementation: InertImplementation) {
    super(undefined as unknown as InertDocument);
    (this as { ownerDocument: InertDocument }).ownerDocument = this;
    this.body = this.appendChild(this.createElement("body"));
  }

  createElement(name: string): InertElement {
    return new InertElement(this, name);
  }
  createTextNode(data: string): InertCharacters {
    return new InertCharacters(this, TEXT, data);
  }
  createDocumentFragment(): InertFragment {
    return new InertFragment(this);
  }
  createTreeWalker(root: InertNode, whatToShow = 0xffffffff): InertWalker {
    return new InertWalker(root, whatToShow);
  }
}

/** A walk through a root's descendants, in order, showing the kinds asked for; it follows the tree as it changes. */
class InertWalker {
  currentNode: InertNode;

  constructor(
    readonly root: InertNode,
    private readonly whatToShow: number,
  ) {
    this.currentNode = root;
  }

  nextNode(): InertNode | null {
    for (let n = following(this.currentNode, this.root); n; n = following(n, this.root)) {
      if ((SHOW[n.nodeType] ?? 0) & this.whatToShow) return (this.currentNode = n);
    }
    return null;
  }
}

class InertImplementation {
  createHTMLDocument(_title?: string): InertDocument {
    return new InertDocument(this);
  }
}

/** The next node after `n` in document order, within `root` */
function following(n: InertNode, root: InertNode): InertNode | null {
  if (n.firstChild) return n.firstChild;
  for (let at: InertNode | null = n; at && at !== root; at = at.parentNode) {
    const next = at.nextSibling;
    if (next) return next;
  }
  return null;
}

/** whether `inner` is under `outer` */
function contains(outer: InertNode, inner: InertNode): boolean {
  for (let at = inner.parentNode; at; at = at.parentNode) if (at === outer) return true;
  return false;
}

/** Every node under `root`, in document order (no recursion: a deep tree is no deeper a stack) */
function* descendants(root: InertNode): Generator<InertNode> {
  for (let n = following(root, root); n; n = following(n, root)) yield n;
}

/** parse5's tree, as inert nodes under `parent` (a template's content stays out, as a browser keeps it apart) */
function adopt(parent: InertParent, from: P.ParentNode): void {
  const doc = parent.ownerDocument;
  const stack: [InertParent, P.ChildNode[]][] = [[parent, [...from.childNodes]]];
  while (stack.length) {
    const [into, todo] = stack[stack.length - 1]!;
    const n = todo.shift();
    if (!n) {
      stack.pop();
      continue;
    }
    if (n.nodeName === "#text") into.appendChild(doc.createTextNode((n as P.TextNode).value));
    else if (n.nodeName === "#comment") into.appendChild(new InertCharacters(doc, COMMENT, (n as P.CommentNode).data));
    else if ("tagName" in n) {
      const el = new InertElement(doc, n.tagName, n.namespaceURI);
      el.attrs = n.attrs.map((a) => ({ name: a.prefix ? `${a.prefix}:${a.name}` : a.name, value: a.value }));
      into.appendChild(el);
      stack.push([el, [...n.childNodes]]);
    }
  }
}

// ── selectors: `*`, a tag, attributes (`[name]`, `[name=value]`, `[name="value"]`), in comma lists

type Match = (el: InertElement) => boolean;
const SIMPLE = /^\s*(\*|[a-z][a-z0-9-]*)?((?:\[[a-z-]+(?:=(?:"[^"]*"|'[^']*'|[^\]'"]*))?\])*)\s*$/i;
const ATTR = /\[([a-z-]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]'"]*)))?\]/gi;
const selectors = new Map<string, Match>();

function selectorOf(selector: string): Match {
  let match = selectors.get(selector);
  if (match) return match;
  const parts = selector.split(",").map((part): Match => {
    const m = SIMPLE.exec(part);
    if (!m || (!m[1] && !m[2])) throw new Error(`Selector not supported here: ${selector}`);
    const tag = m[1] && m[1] !== "*" ? m[1].toLowerCase() : null;
    const attrs = [...(m[2] ?? "").matchAll(ATTR)].map((a) => ({ name: a[1]!.toLowerCase(), value: a[2] ?? a[3] ?? a[4] }));
    return (el) => (!tag || el.localName === tag) && attrs.every((a) => (a.value === undefined ? el.hasAttribute(a.name) : el.getAttribute(a.name) === a.value));
  });
  match = (el) => parts.some((p) => p(el));
  selectors.set(selector, match);
  return match;
}

// ── inline style, read from the attribute each time (so a new style attribute is what it says)

/** keywords a browser gives back in lower case */
const KEYWORDS = new Set(["text-align", "font-weight", "font-style", "text-decoration", "text-decoration-line", "white-space"]);

/** `a: b; c: d` → its declarations (the last of a name wins; `!important` dropped; `;` inside quotes or brackets kept) */
function declarations(style: string): Map<string, string> {
  const out = new Map<string, string>();
  let quote = "";
  let depth = 0;
  let start = 0;
  const take = (end: number) => {
    const decl = style.slice(start, end);
    start = end + 1;
    const colon = decl.indexOf(":");
    if (colon < 0) return;
    const name = decl.slice(0, colon).trim().toLowerCase();
    let value = decl.slice(colon + 1).trim().replace(/\s*!\s*important$/i, "");
    if (!name || !value) return;
    if (KEYWORDS.has(name)) value = value.toLowerCase();
    out.delete(name);
    out.set(name, value);
  };
  for (let i = 0; i < style.length; i++) {
    const c = style[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === ";" && depth === 0) take(i);
  }
  take(style.length);
  return out;
}

class InertStyle {
  constructor(private readonly el: InertElement) {}

  private get all(): Map<string, string> {
    return declarations(this.el.getAttribute("style") ?? "");
  }
  private write(all: Map<string, string>): void {
    if (all.size) this.el.setAttribute("style", [...all].map(([k, v]) => `${k}: ${v};`).join(" "));
    else this.el.removeAttribute("style");
  }

  get length(): number {
    return this.all.size;
  }
  getPropertyValue(name: string): string {
    return this.all.get(name.toLowerCase()) ?? "";
  }
  setProperty(name: string, value: string): void {
    const all = this.all;
    all.delete(name.toLowerCase());
    if (value) all.set(name.toLowerCase(), value);
    this.write(all);
  }
  removeProperty(name: string): string {
    const all = this.all;
    const was = all.get(name.toLowerCase()) ?? "";
    all.delete(name.toLowerCase());
    this.write(all);
    return was;
  }

  get textAlign(): string {
    return this.getPropertyValue("text-align");
  }
  get marginLeft(): string {
    return this.getPropertyValue("margin-left");
  }
  get fontWeight(): string {
    return this.getPropertyValue("font-weight");
  }
  get whiteSpace(): string {
    return this.getPropertyValue("white-space");
  }
  get color(): string {
    return this.getPropertyValue("color");
  }
  set color(v: string) {
    this.setProperty("color", v);
  }
  get width(): string {
    return this.getPropertyValue("width");
  }
  get height(): string {
    return this.getPropertyValue("height");
  }
}

/** A DOM implementation for `parseHtml` and its kin where there's no browser (the phone). */
export const inertDom = new InertImplementation() as unknown as DOMImplementation;
