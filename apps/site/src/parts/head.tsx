import type { SiteCopy } from "../copy";
import { blogMarkdownPath } from "../blog/posts";
import type { BlogPost } from "../blog/types";
import { blogIndexJsonLd, blogPostJsonLd } from "../blog/views";
import { designOf, GITHUB, ORIGIN, SOCIAL_IMAGE, schemeOf, type Route, type SiteDesign } from "../site";
import { faqJsonLd } from "./faq";
import { WINDOWS_STORE } from "../windows";

const jsonLd = (data: unknown) => JSON.stringify(data).replace(/</g, "\\u003c");

/** Everything search engines and link previews read (plan 97 §SEO, plan 361 §Blog). Rendered into <head> by the prerender step. */
export function Head({ route, copy, title, description, post }: { route: Route; copy: SiteCopy; title: string; description: string; post?: BlogPost }) {
  // Midnight is always dark; every other design follows the system, its page colors given to the browser's bar
  const design = designOf(route);
  const scheme = schemeOf(route);
  const dark: Record<Exclude<SiteDesign, "midnight">, string> = { letter: "#0a0a0b", lumen: "#141311" };
  const url = `${ORIGIN}${route.path === "/404.html" ? "/" : route.path}`;
  const app = {
    "@context": "https://schema.org",
    "@type": "SoftwareApplication",
    name: "Terno",
    applicationCategory: "CommunicationApplication",
    operatingSystem: WINDOWS_STORE ? "macOS, Windows, Linux" : "macOS, Linux",
    description: copy.meta.description,
    url: ORIGIN,
    image: SOCIAL_IMAGE,
    offers: { "@type": "Offer", price: "0", priceCurrency: "USD" },
    codeRepository: GITHUB,
  };
  return (
    <>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title}</title>
      <meta name="description" content={description} />
      {route.noindex ? <meta name="robots" content="noindex" /> : <link rel="canonical" href={url} />}
      {!route.noindex && route.alternate && (
        <>
          <link rel="alternate" hrefLang={copy.lang} href={url} />
          <link rel="alternate" hrefLang={copy.lang === "en" ? "es" : "en"} href={`${ORIGIN}${route.alternate}`} />
          <link rel="alternate" hrefLang="x-default" href={`${ORIGIN}${copy.lang === "en" ? route.path : route.alternate}`} />
        </>
      )}
      {scheme === "light" ? (
        <>
          {/* "only": not even a browser's automatic dark theme may darken these pages */}
          <meta name="color-scheme" content="only light" />
          <meta name="theme-color" content="#ffffff" />
        </>
      ) : scheme === "system" && design !== "midnight" ? (
        <>
          <meta name="color-scheme" content="light dark" />
          <meta name="theme-color" media="(prefers-color-scheme: light)" content={design === "lumen" ? "#fbf9f5" : "#ffffff"} />
          <meta name="theme-color" media="(prefers-color-scheme: dark)" content={dark[design]} />
        </>
      ) : (
        <>
          <meta name="color-scheme" content="dark" />
          <meta name="theme-color" content="#08090b" />
        </>
      )}
      <link rel="icon" href="/favicon.svg" type="image/svg+xml" />
      <link rel="icon" href="/favicon-32.png" sizes="32x32" type="image/png" />
      <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
      {/* i18n-ignore: the English-only blog's machine-readable copies (plan 361), titled for crawlers */}
      {route.page === "blog-index" && <link rel="alternate" type="text/plain" href={`${ORIGIN}/llms.txt`} title="Terno llms.txt" />}
      {/* i18n-ignore: as above, an English-only article's Markdown copy */}
      {post && <link rel="alternate" type="text/markdown" href={`${ORIGIN}${blogMarkdownPath(post.slug)}`} title={`${post.title} (Markdown)`} />}
      <meta property="og:type" content={post ? "article" : "website"} />
      <meta property="og:site_name" content="Terno" />
      <meta property="og:title" content={title} />
      <meta property="og:description" content={description} />
      <meta property="og:url" content={url} />
      <meta property="og:image" content={SOCIAL_IMAGE} />
      <meta property="og:image:type" content="image/jpeg" />
      <meta property="og:image:width" content="1200" />
      <meta property="og:image:height" content="630" />
      <meta property="og:image:alt" content={copy.meta.imageAlt} />
      <meta property="og:locale" content={copy.lang === "es" ? "es_ES" : "en_US"} />
      {post && (
        <>
          <meta property="article:published_time" content={post.publishedAt} />
          <meta property="article:modified_time" content={post.updatedAt} />
        </>
      )}
      <meta name="twitter:card" content="summary_large_image" />
      <meta name="twitter:image" content={SOCIAL_IMAGE} />
      <meta name="twitter:image:alt" content={copy.meta.imageAlt} />
      {route.page === "home" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(app) }} />}
      {/* the questions the page shows (Letter and Lumen), the same words (plan 341) */}
      {route.page === "home" && design !== "midnight" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(faqJsonLd(copy)) }} />}
      {route.page === "blog-index" && <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(blogIndexJsonLd()) }} />}
      {post && blogPostJsonLd(post).map((item, i) => <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd(item) }} />)}
    </>
  );
}
