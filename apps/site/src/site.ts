import { BLOG_POSTS } from "./blog/posts";

/** terno.app's fixed facts (plan 97). */
export const ORIGIN = "https://terno.app";
export const GITHUB = "https://github.com/luisiacc/terno";
export const LICENSE_URL = `${GITHUB}/blob/main/LICENSE`;

export const DESIGNS = ["lumen", "midnight", "letter"] as const;
export type SiteDesign = (typeof DESIGNS)[number];
export const DESIGN_NAMES: Record<SiteDesign, string> = { lumen: "Lumen", midnight: "Midnight", letter: "Letter" };
/**
 * the design `/` and `/es/` render; the others are previews at /designs/<id>/. Letter, the calm page (plan 341): one
 * line to flip to "lumen" (the same page) or back to "midnight" (the page before it)
 */
export const SITE_DESIGN: SiteDesign = "letter";
/**
 * the design every other page wears (privacy, terms, the downloads, the waitlist, 404): Letter's column, header and
 * footer, light and dark (plan 341, the owner: every public page in Letter's style, whatever the home page's design)
 */
export const PAGE_DESIGN = "letter" as const satisfies SiteDesign;
/** the design a route renders in: the home page's own, every other page's Letter */
export const designOf = (route: Pick<Route, "page" | "design">): SiteDesign => (route.page === "home" ? route.design : PAGE_DESIGN);
/**
 * light or dark: every live page is always light, the home page too (plan 341, the owner: no dark variant on the site);
 * the design previews under /designs/ keep their own, Midnight's always dark and the others the system's
 */
export type Scheme = "light" | "dark" | "system";
export const schemeOf = (route: Pick<Route, "page" | "design" | "path">): Scheme =>
  !route.path.startsWith("/designs/") ? "light" : route.design === "midnight" ? "dark" : "system";

export type Lang = "en" | "es";
/** the site's languages, each named in itself (the language menu lists them so on every page) */
export const LANGUAGES: readonly { lang: Lang; name: string }[] = [
  { lang: "en", name: "English" },
  { lang: "es", name: "Español" },
];
/** `download`: where a missing release sends you; `linux`: the Linux packages (plan 254); `blog-*`: plan 361 (English only) */
export type PageKind = "home" | "privacy" | "terms" | "download" | "linux" | "waitlist" | "blog-index" | "blog-post" | "404";
export interface Route {
  path: string;
  file: string;
  page: PageKind;
  lang: Lang;
  design: SiteDesign;
  /** blog post slug when `page === "blog-post"` */
  slug?: string;
  /** a design preview or the 404: kept out of search engines and the sitemap */
  noindex: boolean;
  /** the same page in the other language */
  alternate: string | null;
}

const prefix = (lang: Lang) => (lang === "es" ? "/es" : "");
const pagePath = (page: Exclude<PageKind, "404" | "blog-index" | "blog-post">) => (page === "home" ? "/" : page === "linux" ? "/download/linux/" : `/${page}/`);
/** the same page in `lang` */
export const pathIn = (lang: Lang, page: Exclude<PageKind, "404" | "blog-index" | "blog-post">) => `${prefix(lang)}${pagePath(page)}`;

export function routes(): Route[] {
  const list: Route[] = [];
  for (const lang of ["en", "es"] as const) {
    const other = lang === "en" ? "es" : "en";
    for (const page of ["home", "privacy", "terms", "download", "linux", "waitlist"] as const) {
      const path = `${prefix(lang)}${pagePath(page)}`;
      // download and waitlist are where a form or a missing release sends you, not search results
      list.push({ path, file: `${path.slice(1)}index.html`, page, lang, design: SITE_DESIGN, noindex: page === "download" || page === "waitlist", alternate: `${prefix(other)}${pagePath(page)}` });
    }
  }
  // Plan 361: English-only blog index and posts, rendered in Letter light style
  list.push({ path: "/blog/", file: "blog/index.html", page: "blog-index", lang: "en", design: PAGE_DESIGN, noindex: false, alternate: null });
  for (const post of BLOG_POSTS) {
    list.push({ path: `/blog/${post.slug}/`, file: `blog/${post.slug}/index.html`, page: "blog-post", slug: post.slug, lang: "en", design: PAGE_DESIGN, noindex: false, alternate: null });
  }
  for (const design of DESIGNS) list.push({ path: `/designs/${design}/`, file: `designs/${design}/index.html`, page: "home", lang: "en", design, noindex: true, alternate: null });
  // Cloudflare serves the nearest 404.html up the missing path's folders ("404-page"), so /es/… misses get the Spanish one
  list.push({ path: "/404.html", file: "404.html", page: "404", lang: "en", design: SITE_DESIGN, noindex: true, alternate: null });
  list.push({ path: "/es/404.html", file: "es/404.html", page: "404", lang: "es", design: SITE_DESIGN, noindex: true, alternate: null });
  return list;
}
