/**
 * `pnpm --filter @terno/site dev` (plan 97 + plan 360): every page rendered on request through Vite (SSR + HMR'd CSS),
 * plus the shared machine-readable feeds (`/llms.txt`, `/llms-full.txt`, `/blog/<slug>.md`, `/sitemap.xml`,
 * `/robots.txt`). The deployed site is the prerendered build (`pnpm build`); this is only for working on it.
 */
import { readFileSync } from "node:fs";
import { createServer as http } from "node:http";
import { join } from "node:path";
import { createServer } from "vite";

import { ORIGIN } from "../src/site";

const concepts = process.argv.includes("--concepts");
const root = join(import.meta.dirname, "..");
const first = Number(process.env.SITE_DEV_PORT ?? 5190);
// HMR rides on the page server, so there is no second port (24678) to collide with another Vite.
const server = http();
const vite = await createServer({ root, server: { middlewareMode: true, ws: { server } }, appType: "custom" });

server.on("request", (req, res) => {
  vite.middlewares(req, res, async () => {
    try {
      const { pathname: path, searchParams } = new URL(req.url ?? "/", "http://x");
      // Only the proposal server sends explicit download clicks to the release Worker.
      if (concepts && /^\/download\/(mac(-intel)?|windows|linux\/(deb|rpm)(-arm64)?)$/.test(path)) {
        const target = new URL(path, ORIGIN);
        if (searchParams.get("lang") === "es") target.searchParams.set("lang", "es");
        res.writeHead(302, { location: target.href }).end();
        return;
      }
      const mod = (await vite.ssrLoadModule("/src/entry-server.tsx")) as typeof import("../src/entry-server");
      const routes = mod.routes();
      // Serve machine-readable feeds (.md, .txt, .xml) directly before trailing-slash HTML matching (Codex #3)
      const feed = mod.staticTextFiles(routes).find((f) => f.path === path);
      if (feed) {
        res.statusCode = 200;
        res.setHeader("content-type", feed.contentType);
        const mdBlog = /^\/blog\/([a-z0-9-]+)\.md$/.exec(path);
        if (mdBlog) res.setHeader("link", `<https://terno.app/blog/${mdBlog[1]}/>; rel="canonical"`);
        res.end(feed.body);
        return;
      }
      if (path.endsWith(".md") || path.endsWith(".txt") || path.endsWith(".xml")) {
        res.statusCode = 404;
        res.setHeader("content-type", "text/plain; charset=utf-8");
        res.end("Not Found\n");
        return;
      }
      const want = path.endsWith("/") || path.endsWith(".html") ? path : `${path}/`;
      // a miss gets the nearest 404 up its folders, as Cloudflare's "404-page" does (/es/… the Spanish one)
      const route = routes.find((r) => r.path === want) ?? routes.find((r) => r.page === "404" && r.lang === (path.startsWith("/es/") ? "es" : "en"))!;
      const preview = concepts && want.startsWith("/concepts/")
        ? (await vite.ssrLoadModule("/proposals/page.tsx") as typeof import("../proposals/page")).proposal(want)
        : undefined;
      const { head, body, lang, design, scheme } = preview ?? mod.render(route);
      const template = await vite.transformIndexHtml(path, readFileSync(join(root, "index.html"), "utf8"));
      res.statusCode = !preview && route.page === "404" ? 404 : 200;
      res.setHeader("content-type", "text/html; charset=utf-8");
      res.end(template.replace("<!--lang-->", lang).replace("<!--design-->", design).replace("<!--scheme-->", scheme).replace("<!--head-->", head).replace("<!--body-->", body));
    } catch (e) {
      vite.ssrFixStacktrace(e as Error);
      res.statusCode = 500;
      res.end(String((e as Error).stack));
    }
  });
});

// A taken port (another checkout, another dev server) moves us to the next one rather than failing.
let port = first;
server.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EADDRINUSE" || port - first >= 20) throw e;
  server.listen(++port, "127.0.0.1");
});
server.on("listening", () => console.log(`terno.app dev: http://127.0.0.1:${port}/  (blog: http://127.0.0.1:${port}/blog/)`));
server.listen(port, "127.0.0.1");
