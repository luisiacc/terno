import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { THEME_SLIDES } from "./themes";

export function previewFiles(only?: readonly string[]) {
  return THEME_SLIDES.filter(({ shot }) => !only || only.includes(shot)).map(({ base }) => base);
}

export function themePreviews(out: string, only?: readonly string[]) {
  for (const base of previewFiles(only)) {
    execFileSync("magick", [join(out, `${base}.webp`), "-resize", "384x240", "-quality", "76", join(out, `${base}-preview.webp`)]);
  }
}
