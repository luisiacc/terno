/**
 * terno.app's Worker (plan 97). It runs first for every request (Codex 1) so the www redirect and the headers
 * cover everything; static paths go straight to the assets.
 */
import { countDownload, type CountEnv } from "./download-counts";
import { handleDownload, isTarget } from "./download";
import { PRODUCTION_HOST, secure } from "./headers";
import { handleWaitlist, type WaitlistEnv } from "./waitlist";

export interface Env extends WaitlistEnv, CountEnv {
  ASSETS: Fetcher;
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(req.url);
    if (url.hostname === `www.${PRODUCTION_HOST}`) {
      url.hostname = PRODUCTION_HOST;
      return Response.redirect(url.toString(), 301);
    }
    let res: Response;
    if (url.pathname === "/api/waitlist") res = await handleWaitlist(req, env);
    else if (isTarget(url.pathname)) {
      const path = url.pathname;
      // plan 363: counted after the response, by the file it was sent to (or the path, when there was none)
      const served = (file: string | null) => ctx.waitUntil(countDownload(req, file ?? path, file !== null, env));
      res = await handleDownload(req, { waitUntil: (work) => ctx.waitUntil(work), served });
    }
    else if (url.pathname.startsWith("/api/")) res = new Response("Not Found", { status: 404 });
    else res = await env.ASSETS.fetch(req);
    return secure(res, url);
  },
} satisfies ExportedHandler<Env>;
