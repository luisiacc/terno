/** A line per paragraph, as the editor makes them; only what changed is touched (at 30 ms a delta, on long text). */
export function writePreview(el: HTMLElement, text: string, animate = false): void {
  const lines = text.trim() === "" ? [] : text.replace(/\r\n?/g, "\n").trim().split("\n");
  for (let i = 0; i < lines.length; i++) {
    let p = el.children[i] as HTMLElement | undefined;
    if (!p) p = el.appendChild(document.createElement("p"));
    const value = lines[i]!;
    const reveal = animate && i === lines.length - 1;
    const previous = p.dataset.line ?? "";
    if (p.dataset.line === value && (reveal || !p.firstElementChild || !value)) continue;
    p.dataset.line = value;
    if (reveal && value && value.startsWith(previous)) {
      if (!previous) p.replaceChildren(document.createTextNode(""));
      const piece = document.createElement("span");
      piece.className = "stream-piece";
      piece.textContent = value.slice(previous.length);
      p.append(piece);
      if (p.childElementCount > 6) {
        const settled = p.firstElementChild!;
        (p.firstChild as Text).appendData(settled.textContent ?? "");
        settled.remove();
      }
    } else if (value) p.textContent = value;
    else p.replaceChildren(document.createElement("br"));
  }
  while (el.children.length > lines.length) el.lastElementChild!.remove();
}
