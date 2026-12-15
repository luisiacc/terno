// Builds the celebration prototype: the Atelier split view in Atelier's light colours, a sidebar card that offers the
// Christmas theme, and three ways the switch to First Snow could play out.
//   pnpm --filter @terno/backend-dev exec tsx <abs path>/celebrate/build.mts
// Writes celebrate/index.html from template.html (the app's mock) plus proto.html (the card, the scene, the animations).
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { derive } from "../../../../../../packages/ui/src/themes/registry.ts";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const atelier = JSON.parse(readFileSync(join(root, "_baseline/00-atelier.json"), "utf8"));
const snow = JSON.parse(readFileSync(join(root, "round2/astra/01-first-snow.json"), "utf8"));
const vars = (t: Record<string, string>) => Object.entries(t).map(([k, v]) => `--${k}:${v};`).join("");
const tok = (p: any) => ({ ...derive({ mode: "light", ...p.light }), ...(p.light.extra ?? {}) });
// the drawing's own colours (Astra's decor css), scoped to the new theme
const sceneVars = snow.decor.css.match(/\.side \.decor\{(--snow[^}]*)\}/)![1];
const css = `html.atelier{${vars(tok(atelier))}}html.snow{${vars(tok(snow))}${sceneVars}}`;
let page = readFileSync(join(root, "template.html"), "utf8");
page = page.replace(/<script>\/\*TOKENS\*\/<\/script>\s*<script>[\s\S]*?<\/script>/, `<style>${css}</style>`);
page = page.replace(/<script>\nif \(window\.PALETTE\.decor[^\n]*\n/, "<script>\n");
page = page.replace('<html lang="en">', '<html lang="en" class="atelier">');
page = page.replace("<title>Christmas palette</title>", "<title>Christmas theme: the switch</title>");
const proto = readFileSync(join(here, "proto.html"), "utf8").replace('/*SCENE*/""', JSON.stringify(snow.decor.html));
page = page.replace("</body>", proto + "\n</body>");
if (!page.includes("</body>")) page += proto;
writeFileSync(join(here, "index.html"), page);
console.log("wrote", join(here, "index.html"), page.length);
