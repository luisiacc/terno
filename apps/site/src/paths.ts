/**
 * terno.app's fixed pages and where they live, apart from site.ts so the Worker can name them (plan 363's download
 * counts) without bundling the pages' content (the blog's posts).
 */
/** the live site's host: the only one indexed, and the only one whose views are counted (plan 503) */
export const PRODUCTION_HOST = "terno.app";

export type Lang = "en" | "es";
export const LANGS = ["en", "es"] as const satisfies readonly Lang[];
/** the pages every language has */
export const FIXED_PAGES = ["home", "privacy", "terms", "download", "linux", "waitlist"] as const;
export type FixedPage = (typeof FIXED_PAGES)[number];
/** the blog's index; its posts sit under it (plan 361) */
export const BLOG_PATH = "/blog/";

export const prefix = (lang: Lang) => (lang === "es" ? "/es" : "");
export const pagePath = (page: FixedPage) => (page === "home" ? "/" : page === "linux" ? "/download/linux/" : `/${page}/`);
/** the same page in `lang` */
export const pathIn = (lang: Lang, page: FixedPage) => `${prefix(lang)}${pagePath(page)}`;
