import { renderToStaticMarkup } from "react-dom/server";
import { COPY } from "./copy";
import { DESIGN_HOMES } from "./designs";
import { Head } from "./parts/head";
import { SecondaryPage } from "./parts/pages";
import { Lightbox } from "./parts/lightbox";
import { PreviewBar } from "./parts/preview-bar";
import { designOf, routes, schemeOf, type Route } from "./site";

export { routes };

/** One route to its <head> and <body> markup (scripts/prerender.mjs puts them in the built index.html). */
export function render(route: Route): { head: string; body: string; lang: string; design: string; scheme: string } {
  const copy = COPY[route.lang];
  const p = copy.pages;
  const titles: Record<Exclude<Route["page"], "home">, string> = { privacy: p.privacy.title, terms: p.terms.title, download: p.download.title, linux: p.linux.title, waitlist: p.waitlist.title, "404": p.notFound.title };
  const title = route.page === "home" ? copy.meta.title : `${titles[route.page]} · Terno`;
  const description = route.page === "privacy" ? p.privacy.intro : route.page === "terms" ? p.terms.intro : route.page === "linux" ? p.linux.description : copy.meta.description;
  const Home = DESIGN_HOMES[route.design];
  const preview = route.path.startsWith("/designs/");
  const body = route.page === "home" ? (
    <>
      <Home copy={copy} route={route} />
      <Lightbox copy={copy} />
      {preview && <PreviewBar current={route.design} copy={copy} />}
    </>
  ) : (
    <SecondaryPage route={route} copy={copy} />
  );
  return {
    head: renderToStaticMarkup(<Head route={route} copy={copy} title={title} description={description} />),
    body: renderToStaticMarkup(body),
    lang: route.lang,
    design: designOf(route),
    scheme: schemeOf(route),
  };
}
