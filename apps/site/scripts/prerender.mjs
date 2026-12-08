// plan 97 + plan 360: every route to static HTML in dist/ (the client build's index.html is the template), plus
// sitemap.xml, robots.txt, llms.txt, llms-full.txt and /blog/<slug>.md. Run by `pnpm build` after both Vite builds.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const dist = join(root, "dist");
const { render, routes, staticTextFiles } = await import(pathToFileURL(join(root, ".ssr", "entry-server.js")).href);

const template = readFileSync(join(dist, "index.html"), "utf8");
const all = routes();
for (const route of all) {
  const { head, body, lang, design, scheme } = render(route);
  const html = template.replace("<!--lang-->", lang).replace("<!--design-->", design).replace("<!--scheme-->", scheme).replace("<!--head-->", head).replace("<!--body-->", body);
  const file = join(dist, route.file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, html);
}

const texts = staticTextFiles(all);
for (const item of texts) {
  const file = join(dist, item.file);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, item.body);
}

const indexed = all.filter((r) => !r.noindex);
console.log(`prerendered ${all.length} pages (${indexed.length} in the sitemap) and ${texts.length} text/markdown feeds`);
