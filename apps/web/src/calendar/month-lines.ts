// Each visible appointment gets one line before longer titles can use a second.
// The caller has already reserved the multi-day bars and overflow button.
export function wrappingRows(rows: readonly { title: string }[], slots: number): Set<number> {
  const spare = Math.max(0, slots - rows.length);
  if (!spare) return new Set();
  const priority = rows.map(({ title }, index) => ({ index, length: title.length }));
  return new Set(priority.sort((a, b) => b.length - a.length).slice(0, spare).map((row) => row.index));
}
