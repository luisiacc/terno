/**
 * Plan 445 (Codex's code review, 1): what react-native-svg is given of a website's SVG icon. The backend's check (plan 22)
 * is for an SVG drawn as an image, where a reference to the icon's own parts is harmless; react-native-svg expands
 * references natively, so one that loops (`<use>` of its own group, a pattern, a mask or a clip path naming itself) could
 * end the app each time a row draws it. Anything that can refer to another part is refused here: no `href` at all, none of
 * the elements that draw another, and no `url(…)` inside a clip path. Gradients (`fill="url(#g)"`) stay: a gradient draws
 * nothing of the icon. A refused SVG shows initials, as one that doesn't decode.
 */
const REFERS = [/\bhref\s*=/i, /<\s*(use|pattern|marker|mask|symbol|switch)\b/i, /<\s*clipPath\b[^>]*>(?:(?!<\s*\/\s*clipPath\s*>)[\s\S])*url\(/i, /<\s*clipPath\b[^>]*\burl\(/i];

export function drawableSvg(xml: string): boolean {
  return !REFERS.some((re) => re.test(xml));
}

const SVG_PREFIX = "data:image/svg+xml;base64,";

/** the SVG's text from its `data:` URL when the phone may draw it, else null (not SVG, not UTF-8, or it refers to itself) */
export function svgToDraw(url: string): string | null {
  if (!url.startsWith(SVG_PREFIX)) return null;
  try {
    const xml = new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(atob(url.slice(SVG_PREFIX.length)), (c) => c.charCodeAt(0)));
    return drawableSvg(xml) ? xml : null;
  } catch {
    return null;
  }
}

export const isSvgUrl = (url: string): boolean => url.startsWith(SVG_PREFIX);
