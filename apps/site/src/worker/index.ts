/**
 * terno.app's Worker (plan 97). It runs first for every request (Codex 1) so the www redirect and the headers
 * cover everything; static paths go straight to the assets.
 */
import { countDownload, type CountEnv } from "./download-counts";
import { handleDownload, isTarget } from "./download";
import { secure } from "./headers";
import { serveFilm } from "./media";
import { closedWaitlist, handleWaitlist, type WaitlistEnv } from "./waitlist";
import { PRODUCTION_HOST } from "../paths";
import { WINDOWS_STORE } from "../windows";

export interface Env extends WaitlistEnv, CountEnv {
  ASSETS: Fetcher;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    // www and plain http go to https://terno.app; Cloudflare's Always Use HTTPS does the same at the edge, this
    // keeps it true if that setting is ever off (local dev and previews keep their own scheme)
    const production = url.hostname === PRODUCTION_HOST || url.hostname === `www.${PRODUCTION_HOST}`;
    if (production && (url.hostname !== PRODUCTION_HOST || url.protocol === "http:")) {
      url.hostname = PRODUCTION_HOST;
      url.protocol = "https:";
      return Response.redirect(url.toString(), 301);
    }
    let res: Response;
    // plan 367: once Windows ships, the waitlist's page and form lead to the downloads
    const closed = WINDOWS_STORE ? await closedWaitlist(req, url) : null;
    if (closed) res = closed;
    else if (url.pathname === "/api/waitlist") res = await handleWaitlist(req, env);
    else if (isTarget(url.pathname)) {
      const path = url.pathname;
      // plan 363: counted after the response, by the file it was sent to (or the path, when there was none)
      const served = (file: string | null) => ctx.waitUntil(countDownload(req, file ?? path, file !== null, env));
      res = await handleDownload(req, { waitUntil: (work) => ctx.waitUntil(work), served });
    }
    else if (url.pathname.startsWith("/api/")) res = new Response("Not Found", { status: 404 });
    else res = await serveFilm(req, await env.ASSETS.fetch(req), url.pathname);
    return secure(res, url);
  },
} satisfies ExportedHandler<Env>;
