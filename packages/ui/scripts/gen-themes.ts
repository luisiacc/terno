// Writes src/styles/themes.generated.css and src/themes/glass.generated.ts from the registry (checked in; a test fails on drift).
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { generateGlass, generateThemesCss, withGlass } from "../src/themes/generate";

const src = join(import.meta.dirname, "../src");
for (const [file, text] of [["themes/glass.generated.ts", generateGlass()], ["styles/themes.generated.css", generateThemesCss(withGlass())]] as const) {
  writeFileSync(join(src, file), text);
  console.log(`wrote ${join(src, file)}`);
}
