// The public side has no administrative routes or access to the mail store.
import { createServer } from "node:http";
import { readFileSync } from "node:fs";

const asset = (file, type) => ({ body: readFileSync(new URL(file, import.meta.url)), type });
const assets = new Map([
  ["/index.html", asset("index.html", "text/html; charset=utf-8")],
  ["/guest.js", asset("guest.js", "text/javascript")],
  ["/guest.css", asset("guest.css", "text/css")],
  ["/terno.svg", asset("../../brand/terno-mark-blue.svg", "image/svg+xml")],
]);
export function guestServer(store) {
  return createServer(async (req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-security-policy", "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-content-type-options", "nosniff");
    const path = req.url === "/" ? "/index.html" : req.url;
    try {
      if (req.method === "GET" && assets.has(path)) {
        const { type, body } = assets.get(path);
        res.setHeader("content-type", type);
        return res.end(body);
      }
      const feed = /^\/feed\/([a-f0-9-]{36})\.ics$/.exec(path);
      if (req.method === "GET" && feed) {
        res.setHeader("content-type", "text/calendar; charset=utf-8");
        return res.end(store.roster(feed[1]));
      }
      if (path === "/guest" && req.method === "POST" && req.headers["content-type"] === "application/json") {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 2048) throw new Error("size");
          chunks.push(chunk);
        }
        res.setHeader("content-type", "application/json");
        return res.end(JSON.stringify(store.visitor(JSON.parse(Buffer.concat(chunks).toString("utf8")))));
      }
      res.writeHead(404).end();
    } catch { res.writeHead(409).end(); }
  });
}
