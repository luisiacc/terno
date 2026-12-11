import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { THEME_SLIDES } from "./themes";

export function themePreviews(out: string) {
  for (const { base } of THEME_SLIDES) {
    execFileSync("magick", [join(out, `${base}.webp`), "-resize", "384x240", "-quality", "76", join(out, `${base}-preview.webp`)]);
  }
}
