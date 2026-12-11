/**
 * Plan 301: the admin page's routes. Off (a plain 404) unless `adminEnabled`; every page needs the admin cookie, every
 * POST also the configured origin. Pages are HTML; nothing here answers in the app's JSON.
 */
import type { Ctx } from "../context";
import { readCapped } from "../http";
import { AdminError, inputOf, runAction } from "./actions";
import { ADMIN_PAGES, href, page, PAGE_HEADERS, type AdminPage, type PageContent } from "./html";
import { accountPage, actionName, claimPage, logListPage, messagePage, overviewPage, type Notice } from "./pages";
import { accountView, claimView, LOG_PAGE, logEntry, logPage, needsLook, overview, search } from "./read";
import { acceptLoginCode, adminEnabled, sameOrigin, sessionCookie, signedIn } from "./session";
import { accountUsagePage, usagePage } from "./usage-pages";
import { PLAN_ACTIONS, plansHref, plansPage, runPlanAction, type PlanAction } from "./plans";
import { catalogOf } from "../catalog";
import { html as htmlT } from "./html";
import { sandboxTaken } from "../apple/state";
import { accountUsage, GROUPINGS, parseMonth, usageOverview, type Grouping } from "./usage-read";
import { monthOf } from "../relay/ledger";

export { adminEnabled };

export const ADMIN_ROUTES = ["GET /admin", "GET /admin/login", "GET /admin/account", "GET /admin/claim", "GET /admin/log", "GET /admin/usage", "GET /admin/usage/account", "GET /admin/plans", "POST /admin/action"] as const;

/** plan 305: where the login goes on to: one of the admin's own pages, exactly, else the overview */
const nextPage = (raw: string | null): AdminPage => ((ADMIN_PAGES as readonly string[]).includes(raw ?? "") ? (raw as AdminPage) : "/admin");

export const isAdminPath = (path: string) => path === "/admin" || path.startsWith("/admin/");

/** a page, marked with whose data it shows when that isn't this machine's (plan 302: `pnpm admin:staging` sets it) */
const htmlResponse = (c: Ctx, content: PageContent, status = 200) => new Response(page(content, c.env.ADMIN_TARGET ?? null), { status, headers: PAGE_HEADERS });
const redirect = (to: string, extra: Record<string, string> = {}) => new Response(null, { status: 303, headers: { location: to, "cache-control": "no-store", ...extra } });
const notFound = () => new Response("Not found", { status: 404, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

/** how to come back signed in: the command that started this admin (review #6) */
const signInAgain = (c: Ctx) => `Run ${c.env.ADMIN_TARGET ? `pnpm admin:${c.env.ADMIN_TARGET.toLowerCase()}` : "pnpm --filter @terno/cloud admin"} in a terminal to open this page signed in.`;

export async function admin(c: Ctx): Promise<Response> {
  const route = `${c.req.method} ${c.url.pathname}`;
  if (!(ADMIN_ROUTES as readonly string[]).includes(route)) return notFound();
  if (route === "GET /admin/login") {
    // the code is in this URL once: a used, expired or forged one signs nobody in
    if (!(await acceptLoginCode(c, c.url.searchParams.get("code") ?? ""))) return htmlResponse(c, messagePage("Sign in again", `That sign-in link has expired or was used. ${signInAgain(c)}`), 403);
    return redirect(href(nextPage(c.url.searchParams.get("next"))), { "set-cookie": await sessionCookie(c) });
  }
  if (!(await signedIn(c))) return htmlResponse(c, messagePage("Signed out", signInAgain(c)), 401);
  if (c.req.method === "POST") {
    if (!sameOrigin(c)) return htmlResponse(c, messagePage("Refused", "That form wasn't sent from this page."), 403);
    return action(c);
  }
  const p = c.url.searchParams;
  switch (route) {
    case "GET /admin": {
      const q = p.get("q") ?? "";
      const found = q ? await search(c.env.DB, q) : null;
      if (found && "go" in found) return redirect(target(found.go));
      return htmlResponse(c, overviewPage(await overview(c.env.DB, c.now, { sandbox: sandboxTaken(c.env) }), c.now, q, found ? found.accounts : null, await needsLook(c.env.DB, c.now)));
    }
    case "GET /admin/account":
      return accountResponse(c, p.get("id") ?? "", await doneNotice(c));
    case "GET /admin/claim":
      return claimResponse(c, p.get("id") ?? "", await doneNotice(c));
    case "GET /admin/usage": {
      const month = parseMonth(p.get("month")) ?? monthOf(c.now);
      const by = (GROUPINGS as readonly string[]).includes(p.get("by") ?? "") ? (p.get("by") as Grouping) : "user";
      return htmlResponse(c, usagePage(await usageOverview(c.env.DB, month, by, c.now, { sandbox: sandboxTaken(c.env) }), by));
    }
    case "GET /admin/usage/account": {
      const view = await accountView(c.env.DB, p.get("id") ?? "", c.now, { sandbox: sandboxTaken(c.env) });
      if (!view) return htmlResponse(c, messagePage("Not found", "There's no such account."), 404);
      const month = parseMonth(p.get("month")) ?? monthOf(c.now);
      return htmlResponse(c, accountUsagePage(view, await accountUsage(c.env.DB, view.account.id, month), monthOf(c.now)));
    }
    case "GET /admin/plans": {
      const n = await doneNotice(c);
      return htmlResponse(c, plansPage(await catalogOf(c), n ? htmlT`<div class="notice good" role="status"><strong>${n.text}</strong>${n.detail ? htmlT`<div class="mono muted">${n.detail}</div>` : ""}</div>` : null));
    }
    case "GET /admin/log": {
      const before = Number(p.get("before"));
      const rows = await logPage(c.env.DB, Number.isSafeInteger(before) && before > 0 ? before : null);
      return htmlResponse(c, logListPage(rows, rows.length === LOG_PAGE ? rows.at(-1)!.id : null));
    }
  }
  return notFound();
}

/** `account:<id>` or `claim:<id>` → that page */
function target(back: string): string {
  const [kind, id = ""] = back.split(/:(.*)/s);
  return kind === "claim" ? href("/admin/claim", { id }) : kind === "account" ? href("/admin/account", { id }) : href("/admin");
}

/** after an action: its log row, read back by id (nothing the browser sent is shown) */
async function doneNotice(c: Ctx): Promise<Notice> {
  const id = Number(c.url.searchParams.get("done"));
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const entry = await logEntry(c.env.DB, id);
  return entry ? { kind: "good", text: `${actionName(entry.action)}.`, detail: entry.detail } : null;
}

async function accountResponse(c: Ctx, id: string, n: Notice, status = 200): Promise<Response> {
  const view = await accountView(c.env.DB, id, c.now, { sandbox: sandboxTaken(c.env) });
  return view ? htmlResponse(c, accountPage(view, c.now, n), status) : htmlResponse(c, messagePage("Not found", "There's no such account."), 404);
}

async function claimResponse(c: Ctx, id: string, n: Notice, status = 200): Promise<Response> {
  const view = await claimView(c.env.DB, id);
  return view ? htmlResponse(c, claimPage(view, c.now, n), status) : htmlResponse(c, messagePage("Not found", "There's no such purchase."), 404);
}

async function action(c: Ctx): Promise<Response> {
  let form: FormData;
  try {
    const body = await readCapped(c.req, 16_384);
    form = await new Response(body, { headers: { "content-type": c.req.headers.get("content-type") ?? "" } }).formData();
  } catch {
    return htmlResponse(c, messagePage("Refused", "That form couldn't be read."), 400);
  }
  const input = inputOf(form);
  const back = input.get("back");
  // plan 308: the catalog's actions, back to the Plans page
  const name = input.get("action");
  if ((PLAN_ACTIONS as readonly string[]).includes(name)) {
    try {
      // the owner (2026-11-29): a note is welcome, never required here; the log says what changed either way
      const reason = input.get("reason").trim().slice(0, 500) || "—";
      return redirect(plansHref(await runPlanAction(c, name as PlanAction, input, reason)));
    } catch (error) {
      if (!(error instanceof AdminError)) throw error;
      return htmlResponse(c, plansPage(await catalogOf(c), htmlT`<div class="notice bad" role="status"><strong>${error.message}</strong></div>`), 400);
    }
  }
  try {
    const done = await runAction(c, input.get("action"), input);
    const [kind, id = ""] = back.split(/:(.*)/s);
    if (kind === "claim") return redirect(href("/admin/claim", { id, done: done.logId }));
    // plan 349: an action on a subscription nobody holds has no account to show: the log has it
    if (done.accountId === null) return redirect(href("/admin/log"));
    return redirect(href("/admin/account", { id: done.accountId, done: done.logId }));
  } catch (error) {
    if (!(error instanceof AdminError)) throw error;
    const n: Notice = { kind: "bad", text: error.message };
    const [kind, id = ""] = back.split(/:(.*)/s);
    if (kind === "claim") return claimResponse(c, id, n, 400);
    if (kind === "account") return accountResponse(c, id, n, 400);
    return htmlResponse(c, messagePage("Not done", error.message), 400);
  }
}
