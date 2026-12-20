import { createServer } from "node:http";

export function feedServer(store) {
  return createServer((req, res) => {
    res.setHeader("cache-control", "no-store");
    res.setHeader("content-security-policy", "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader("referrer-policy", "no-referrer");
    res.setHeader("x-content-type-options", "nosniff");
    const feed = /^\/feed\/([a-f0-9-]{36})\.ics$/.exec(req.url);
    if (req.method !== "GET" || !feed) return res.writeHead(404).end();
    try {
      const ics = store.roster(feed[1]);
      res.setHeader("content-type", "text/calendar; charset=utf-8");
      res.end(ics);
    } catch { res.writeHead(409).end(); }
  });
}
