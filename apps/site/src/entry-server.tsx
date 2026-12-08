import { renderToStaticMarkup } from "react-dom/server";
import { staticTextFiles } from "./blog/feeds";
import { postBySlug } from "./blog/posts";
import { BlogIndexPage, BlogPostPage } from "./blog/views";
import { COPY } from "./copy";
import { DESIGN_HOMES } from "./designs";
import { Head } from "./parts/head";
import { Lightbox } from "./parts/lightbox";
import { SecondaryPage } from "./parts/pages";
import { PreviewBar } from "./parts/preview-bar";
import { designOf, routes, schemeOf, type Route } from "./site";

export { routes, staticTextFiles };

const BLOG_INDEX_TITLE = "Blog · Terno";
const BLOG_INDEX_DESCRIPTION = "Plain-English guides to faster, private desktop email, local search, follow-ups, IMAP setup, and connecting AI agents over MCP.";

/** One route to its <head> and <body> markup (scripts/prerender.mjs puts them in the built index.html). */
export function render(route: Route): { head: string; body: string; lang: string; design: string; scheme: string } {
  const copy = COPY[route.lang];
  const p = copy.pages;
  const post = route.page === "blog-post" && route.slug ? postBySlug(route.slug) : undefined;
  const secondaryTitles: Record<"privacy" | "terms" | "download" | "linux" | "waitlist" | "404", string> = {
    privacy: p.privacy.title,
    terms: p.terms.title,
    download: p.download.title,
    linux: p.linux.title,
    waitlist: p.waitlist.title,
    "404": p.notFound.title,
  };
  const title =
    route.page === "home"
      ? copy.meta.title
      : route.page === "blog-index"
        ? BLOG_INDEX_TITLE
        : route.page === "blog-post"
          ? post
            ? `${post.title} · Terno Blog`
            : `${p.notFound.title} · Terno`
          : `${secondaryTitles[route.page]} · Terno`;
  const description =
    route.page === "privacy"
      ? p.privacy.intro
      : route.page === "terms"
        ? p.terms.intro
        : route.page === "linux"
          ? p.linux.description
          : route.page === "blog-index"
            ? BLOG_INDEX_DESCRIPTION
            : post
              ? post.description
              : copy.meta.description;
  const Home = DESIGN_HOMES[route.design];
  const preview = route.path.startsWith("/designs/");
  const body =
    route.page === "home" ? (
      <>
        <Home copy={copy} route={route} />
        <Lightbox copy={copy} />
        {preview && <PreviewBar current={route.design} copy={copy} />}
      </>
    ) : route.page === "blog-index" ? (
      <BlogIndexPage copy={copy} route={route} />
    ) : post ? (
      <BlogPostPage copy={copy} route={route} post={post} />
    ) : (
      <SecondaryPage route={route} copy={copy} />
    );
  return {
    head: renderToStaticMarkup(<Head route={route} copy={copy} title={title} description={description} post={post} />),
    body: renderToStaticMarkup(body),
    lang: route.lang,
    design: designOf(route),
    scheme: schemeOf(route),
  };
}
