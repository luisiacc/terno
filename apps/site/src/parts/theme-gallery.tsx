import { builtinTheme } from "@terno/ui/themes/registry";
import { THEME_SLIDES } from "../../shots/themes";
import type { SiteCopy } from "../copy";
import { ArrowLeft, ChevronRight } from "./icons";
import { Window } from "./window";

export function ThemeGallery({ copy }: { copy: SiteCopy }) {
  const text = copy.horizon.gallery;
  const names: Record<string, string> = {
    "terno-light": text.ternoLight, "terno-dark": text.ternoDark,
    "graphite-light": copy.designs.graphite, "graphite-dark": copy.designs.graphite,
    "relief-light": copy.designs.relief, "relief-dark": copy.designs.relief,
    "prism-light": copy.designs.prism, "prism-dark": copy.designs.prism,
  };
  const slides = THEME_SLIDES.map(({ id, mode, design, base }) => {
    const name = names[id] ?? builtinTheme(id)!.name;
    const label = `${name} · ${copy.shot[mode]} · ${copy.designs[design]}`;
    return { id, name, label, design, mode, base: `/shots/${base}` };
  });
  const current = slides[0]!;
  const sources = (base: string) => `${base}.webp 1280w, ${base}@2x.webp 2560w`;
  return (
    <div className="theme-gallery" data-illustration="themes" data-testid="looks" role="group" aria-label={text.title}>
      <div className="theme-stage">
        {[-2, -1, 1, 2, 0].map((offset) => {
          const slide = slides.at(offset)!;
          const target = offset ? { "data-offset": offset, tabIndex: -1 } : { "data-selected": true, "aria-label": copy.shot.enlarge };
          const outer = Math.abs(offset) === 2;
          return (
            <a key={offset} {...target} href={`${slide.base}@2x.webp`}>
              <Window className="letter-window">
                <img loading="lazy" fetchPriority="low" src={`${slide.base}.webp`} srcSet={outer ? `${slide.base}-preview.webp 384w, ${sources(slide.base)}` : sources(slide.base)}
                  sizes={outer ? "(min-width: 1314px) 696px, (min-width: 761px) 53vw, 1vw" : "(min-width: 1314px) 696px, (min-width: 761px) 53vw, 80vw"}
                  alt={slide.label} width="1280" height="800" draggable={false} />
              </Window>
            </a>
          );
        })}
      </div>
      <div className="theme-nav">
        <button type="button" data-step="-1" aria-label={text.previous} hidden><ArrowLeft size={18} /></button>
        <div aria-live="polite" aria-atomic="true">
          <strong>{current.name}</strong>
          <span>{copy.shot[current.mode]} · {copy.designs[current.design]} · 1 / {slides.length}</span>
        </div>
        <button type="button" data-step="1" aria-label={text.next} hidden><ChevronRight size={18} /></button>
      </div>
      <div className="theme-strip">
        {slides.map(({ id, name, label, base, mode, design }, i) => (
          <a key={id} data-theme-id={id} data-sources={sources(base)} data-name={name} data-meta={`${copy.shot[mode]} · ${copy.designs[design]}`}
            href={`${base}@2x.webp`} aria-current={i === 0 ? "true" : undefined} title={label}>
            <img loading="lazy" fetchPriority="low" src={`${base}-preview.webp`} alt={label} width="384" height="240" draggable={false} />
          </a>
        ))}
      </div>
    </div>
  );
}
