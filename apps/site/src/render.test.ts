import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { COPY } from "./copy";
import { POLICY_DATES } from "./copy/windows";
import { cents, figure, PRO_PRICE, PRO_PRICE_SHORT, usd, YEARLY_MONTH, YEARLY_SAVING } from "./pro-price.mjs";
import { ASK_APPS } from "./parts/agents-ask";
import { BLOG_POSTS, blogMarkdownPath, blogPath } from "./blog/posts";
import { render, routes, staticTextFiles } from "./entry-server";
import { BUILTIN_THEMES as ALL_THEMES, DEFAULT_AGENTS, DESIGN_IDS, PRO_MONTHLY, PRO_YEARLY } from "@terno/core";
import { CHRISTMAS_THEMES } from "@terno/ui/themes/registry";
import APP_EN from "../../../packages/i18n/src/locales/en";
import APP_ES from "../../../packages/i18n/src/locales/es";
import { DESIGNS, GITHUB, SITE_DESIGN, type Route } from "./site";
import { DESIGN_SHOTS } from "./parts/shot";
import { FREE_POINTS, PRO_POINTS } from "./parts/pricing";
import { plainAnswer } from "./parts/faq";
import { CALM_AI, CALM_EARLY, CALM_FREE, CALM_HERO, CALM_LOOKS, CALM_PEOPLE, CALM_TRUST, CALM_WM, CLOSING_DOWNLOAD } from "./parts/calm";
import { SOLO_PAD, STAGES } from "./parts/stage-geometry";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import shots from "./shots.json";
import { THEME_SLIDES } from "../shots/themes";
import { previewFiles } from "../shots/previews";

/** a month of the yearly price, to the cent, as the copy says it (plan 459: US$94.99 a year is US$7.92) */
/**
 * The palettes the site counts and shows: the app's but the seasonal ones, as setup lists them (plan 465, the owner: a new
 * user meets the Christmas palettes through the sidebar's December card, never as a pick)
 */
const BUILTIN_THEMES = ALL_THEMES.filter((t) => !CHRISTMAS_THEMES.includes(t.id));

const perMonth = (Math.round((PRO_YEARLY.amount / 12) * 100) / 100).toFixed(2);
import { FILED_WINDOW, HERO_WINDOW, SHORTCUTS_WINDOW, VIEWPORT } from "../shots/windows";

// plan 367: these are the site before Windows ships (the waitlist, "Mac and Linux"), so they render it as such whatever
// src/windows.ts says: setting the Store's ID mustn't fail the deploy's tests (Codex review). The site once it ships is
// windows-ships.test.ts's.
vi.mock("./windows", async (original) => ({ ...(await original<typeof import("./windows")>()), WINDOWS_STORE: null }));

/** a home page in a language, in a design by name (the previews are English only; / and /es/ render SITE_DESIGN) */
const homeIn = (lang: "en" | "es", design: (typeof DESIGNS)[number]): Route => ({ ...routes().find((r) => r.path === (lang === "es" ? "/es/" : "/"))!, design });
const LANGS = ["en", "es"] as const;
/** Midnight, now a preview, keeps the page plan 341 replaced in Letter and Lumen: its tests render it by name */
const MIDNIGHT_HOMES = LANGS.map((lang) => homeIn(lang, "midnight"));
/** the designs that render the calm page (plan 341) */
const CALM_DESIGNS = ["letter", "lumen"] as const;

describe("prerendered pages", () => {
  for (const route of routes()) {
    it(`${route.path}: one h1, title, description, alt on every image, indexing as intended`, () => {
      const { head, body, lang } = render(route);
      const doc = new JSDOM(`<!doctype html><html lang="${lang}"><head>${head}</head><body>${body}</body></html>`).window.document;
      expect(doc.querySelectorAll("h1")).toHaveLength(1);
      const meta = (key: string) => [...doc.querySelectorAll(`meta[${key.startsWith("og:") ? "property" : "name"}="${key}"]`)].map((tag) => tag.getAttribute("content"));
      const image = "https://terno.app/shots/terno-inbox.jpg";
      expect(meta("og:image:type")).toEqual(["image/jpeg"]);
      expect(meta("og:image:width")).toEqual(["1200"]);
      expect(meta("og:image:height")).toEqual(["630"]);
      expect(meta("twitter:card")).toEqual(["summary_large_image"]);
      for (const key of ["og:image", "twitter:image"]) {
        expect(meta(key)).toEqual([image]);
        expect(meta(`${key}:alt`)).toEqual([COPY[route.lang].meta.imageAlt]);
      }
      // the card's alt reads its headline
      expect(COPY[route.lang].meta.imageAlt).toContain(COPY[route.lang].meta.socialHeadline.replaceAll("\n", " "));
      for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
        const schema = JSON.parse(script.textContent!);
        if (["SoftwareApplication", "BlogPosting"].includes(schema["@type"])) expect(schema.image).toBe(image);
      }
      expect(doc.title.length).toBeGreaterThan(10);
      expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")?.length).toBeGreaterThan(50);
      for (const img of doc.querySelectorAll("img:not([data-lightbox-img])")) {
        if (img.closest(".horizon-providers")) {
          expect(img.getAttribute("alt")).toBe("");
          expect(img.closest("li")?.textContent).toBeTruthy();
        } else expect(img.getAttribute("alt"), img.outerHTML).toBeTruthy();
      }
      expect(doc.querySelector("main#main")).not.toBeNull();
      // no inline style or script: the CSP (style-src/script-src 'self') would refuse them
      expect(doc.querySelectorAll("[style]")).toHaveLength(0);
      expect([...doc.querySelectorAll("script")].every((s) => s.type === "application/ld+json")).toBe(true);
      const robots = doc.querySelector('meta[name="robots"]')?.getAttribute("content");
      const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute("href");
      if (route.noindex) {
        expect(robots).toBe("noindex");
        expect(canonical).toBeUndefined();
      } else {
        expect(robots).toBeUndefined();
        expect(canonical).toBe(`https://terno.app${route.path}`);
        // Bilingual routes emit en, es and x-default hreflang links; English-only blog pages emit none (plan 361)
        expect(doc.querySelectorAll('link[rel="alternate"][hreflang]')).toHaveLength(route.alternate ? 3 : 0);
      }
      if (route.page === "home") {
        expect(doc.querySelector(`a[href="${route.lang === "es" ? "/download/mac?lang=es" : "/download/mac"}"]`)).not.toBeNull();
        // plan 359: and the Intel Mac's, in the page's language
        expect(doc.querySelector(`a[href="${route.lang === "es" ? "/download/mac-intel?lang=es" : "/download/mac-intel"}"]`)).not.toBeNull();
        // Midnight's page holds Windows' waitlist; the calm page links to the waitlist's own page (plan 341, ninth round)
        if (route.design === "midnight") expect(doc.querySelector("#waitlist form[action='/api/waitlist']")).not.toBeNull();
        else expect(doc.querySelector(`a[href="${route.lang === "es" ? "/es/waitlist/" : "/waitlist/"}"]`)).not.toBeNull();
      }
    });
  }

  it("only the public pages per language plus the English blog are indexable; previews and the 404 aren't", () => {
    expect(routes().filter((r) => !r.noindex).map((r) => r.path)).toEqual([
      "/",
      "/privacy/",
      "/terms/",
      "/download/linux/",
      "/es/",
      "/es/privacy/",
      "/es/terms/",
      "/es/download/linux/",
      "/blog/",
      ...BLOG_POSTS.map((p) => blogPath(p.slug)),
    ]);
  });

  it("every home design and every plain page links Privacy and Terms in its language; Terms bans illegal, abusive and NSFW generation (Creem's review)", () => {
    for (const route of routes()) {
      if (route.path.startsWith("/designs/")) continue;
      const doc = new JSDOM(render(route).body).window.document;
      const hrefs = new Set([...doc.querySelectorAll("footer a")].map((a) => a.getAttribute("href")));
      const es = route.lang === "es" ? "/es" : "";
      expect(hrefs.has(`${es}/privacy/`), route.path).toBe(true);
      expect(hrefs.has(`${es}/terms/`), route.path).toBe(true);
      // a plain page offers itself in the other language
      if (route.page !== "home" && route.alternate) expect(hrefs.has(route.alternate), route.path).toBe(true);
    }
    for (const lang of ["en", "es"] as const)
      for (const design of DESIGNS) {
        const doc = new JSDOM(render({ ...routes().find((r) => r.page === "home" && r.lang === lang)!, design }).body).window.document;
        expect([...doc.querySelectorAll("footer a")].some((a) => a.getAttribute("href") === (lang === "es" ? "/es/terms/" : "/terms/")), `${lang} ${design}`).toBe(true);
      }
    const bans = { en: [/may not use Terno/, /illegal content/, /abusive content/, /NSFW content/], es: [/No puedes usar Terno/, /contenido ilegal/, /contenido abusivo/, /NSFW \(no apto para el trabajo\)/] };
    for (const lang of ["en", "es"] as const) {
      const terms = new JSDOM(render(routes().find((r) => r.page === "terms" && r.lang === lang)!).body).window.document;
      const aup = terms.querySelector("section#acceptable-use")?.textContent ?? "";
      for (const ban of bans[lang]) expect(aup, `${lang} ${ban}`).toMatch(ban);
      expect(terms.querySelector('a[href="mailto:support@terno.app"]'), lang).not.toBeNull();
      // the privacy page's AI section points at the rules
      const privacy = new JSDOM(render(routes().find((r) => r.page === "privacy" && r.lang === lang)!).body).window.document;
      expect(privacy.querySelector(`section#ai a[href="${lang === "es" ? "/es" : ""}/terms/#acceptable-use"]`), lang).not.toBeNull();
    }
  });

  it("the Spanish home page is in Spanish", () => {
    const es = routes().find((r) => r.path === "/es/")!;
    expect(render(es).body).toContain(COPY.es.skip);
    expect(render(es).body).not.toContain(COPY.en.skip);
    for (const design of DESIGNS) {
      const body = render(homeIn("es", design)).body;
      for (const title of [COPY.en.calm.hero.title, COPY.en.hero.title, COPY.en.pricing.title]) expect(body, design).not.toContain(title);
    }
  });
});

describe("screenshots", () => {
  it("every picture is in the page in light and dark, with its switch and enlarge button", () => {
    const home = routes().find((r) => r.path === "/")!;
    const doc = new JSDOM(render(home).body).window.document;
    const shots = [...doc.querySelectorAll("[data-shot]")];
    expect(shots.length).toBeGreaterThan(5);
    for (const shot of shots) {
      const modes = [...shot.querySelectorAll(":scope > img")].map((i) => i.getAttribute("data-mode"));
      expect(modes).toEqual(["light", "dark"]);
      // the largest file: 2×, or 3× where it was taken (plan 377: the hero)
      for (const img of shot.querySelectorAll(":scope > img")) expect(img.getAttribute("data-full")).toMatch(/^\/shots\/.+-(light|dark)@[23]x\.webp(?:\?v=[23])?$/);
      expect(shot.querySelectorAll("button[data-show]")).toHaveLength(2);
      expect(shot.querySelector("button[data-zoom]")).not.toBeNull();
    }
    expect(doc.querySelector("dialog[data-lightbox]")).not.toBeNull();
  });

  it("every home design, in each language, offers the Mac and Linux downloads and the Windows waitlist (plan 254)", () => {
    for (const lang of ["en", "es"] as const)
      for (const design of DESIGNS) {
        const route = { ...routes().find((r) => r.path === (lang === "es" ? "/es/" : "/"))!, design };
        const page = new JSDOM(render(route).body).window.document;
        const copy = COPY[lang];
        const where = `${lang} ${design}`;
        const hrefs = [...page.querySelectorAll("a")].map((a) => a.getAttribute("href"));
        // the hero and the closing each have both, and each plan's button and the line under it (the twelfth round); plan
        // 359: every Mac button a choice of both Macs, and each plan's Linux link (shown off a Mac) beside its line's. Each
        // place has every computer twice (the owner, 2026-12-11): its main button and its entry in "Other systems"
        const places = 2;
        expect(hrefs.filter((h) => h === (lang === "es" ? "/download/mac?lang=es" : "/download/mac")), where).toHaveLength(places * 2 + 2);
        expect(hrefs.filter((h) => h === (lang === "es" ? "/download/mac-intel?lang=es" : "/download/mac-intel")), where).toHaveLength(places * 2 + 2);
        expect(hrefs.filter((h) => h === (lang === "es" ? "/es/download/linux/" : "/download/linux/")), where).toHaveLength(places * 2 + 4);
        // the header's Download goes to the hero's buttons, not to one platform's file
        expect(page.getElementById("download")?.querySelector('a[href^="/download/mac"]'), where).not.toBeNull();
        expect(hrefs, where).toContain("#download");
        expect(page.body.textContent, where).toContain(`${copy.download.other} · ${copy.download.otherSub}`);
        // Windows only: no platform to choose, and the form says Windows (the calm page's is the waitlist's own page)
        const form = design === "midnight" ? page.querySelector("#waitlist form")! : new JSDOM(render(routes().find((r) => r.path === (lang === "es" ? "/es/waitlist/" : "/waitlist/"))!).body).window.document.querySelector("form")!;
        expect(form.querySelector("select"), where).toBeNull();
        expect(form.querySelector('input[name="platform"]')?.getAttribute("value"), where).toBe("windows");
      }
  });

  it("plan 307: every home design, in each language, gives Pro's monthly and yearly prices and the 14-day guarantee, linked to the terms' Refunds", () => {
    for (const lang of ["en", "es"] as const)
      for (const design of DESIGNS) {
        const route = { ...routes().find((r) => r.path === (lang === "es" ? "/es/" : "/"))!, design };
        const page = new JSDOM(render(route).body).window.document;
        const where = `${lang} ${design}`;
        // every design gives them in its Pricing section (Midnight since 2026-11-30, Letter and Lumen since plan 341)
        const prices = page.getElementById("pricing")!.textContent!;
        for (const amount of [`US$${PRO_MONTHLY.amount}`, `US$${PRO_YEARLY.amount}`]) expect(prices, where).toContain(amount);
        const guarantee = page.querySelector("[data-testid=pro-guarantee]");
        expect(guarantee?.textContent, where).toContain(lang === "es" ? "Garantía de devolución de 14 días" : "14-day money-back guarantee");
        expect(guarantee?.querySelector("a")?.getAttribute("href"), where).toBe(lang === "es" ? "/es/terms/#refunds" : "/terms/#refunds");
      }
    // the anchor it links to is the terms' Refunds section, which says the same 14 days
    for (const path of ["/terms/", "/es/terms/"]) {
      const terms = new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;
      expect(terms.getElementById("refunds")?.textContent, path).toMatch(/14/);
      // Codex review #9: the AI guard is a month's, on a yearly plan too
      expect(terms.body.textContent, path).toContain(path.startsWith("/es/") ? "en el plan anual, cada mes del año" : "on a yearly plan, each month of the year");
    }
  });

  it("the owner (2026-11-30): the home page's pricing shows Free and Pro side by side, linked from the header, at the app's own prices, each leading to the download, in either language", () => {
    for (const lang of LANGS)
      for (const design of DESIGNS) {
      const copy = COPY[lang];
      const page = new JSDOM(render(homeIn(lang, design)).body).window.document;
      expect(page.querySelector('header a[href="#pricing"]')?.textContent, lang).toBe(copy.nav.pricing);
      const pricing = page.getElementById("pricing")!;
      const free = pricing.querySelector("[data-testid=plan-free]")!;
      const pro = pricing.querySelector("[data-testid=plan-pro]")!;
      expect(free.querySelector("[data-testid=plan-price]")?.textContent, lang).toBe("US$0");
      // Pro's prices are the app's: what checkout charges for the built-in Pro, each with its period
      expect([PRO_MONTHLY.currency, PRO_YEARLY.currency]).toEqual(["USD", "USD"]);
      expect(pro.querySelector("[data-testid=plan-price]")?.textContent, lang).toBe(`US$${PRO_MONTHLY.amount}`);
      expect(pro.querySelector("[data-testid=plan-per]")?.textContent, lang).toBe(lang === "es" ? "al mes" : "a month");
      expect(pro.querySelector("[data-testid=plan-yearly]")?.textContent, lang).toBe(lang === "es" ? `o US$${PRO_YEARLY.amount} al año (US$${perMonth} al mes)` : `or US$${PRO_YEARLY.amount} a year (US$${perMonth} a month)`);
      // the yearly saving follows the two prices (34% at US$11.99 and US$94.99)
      const saving = Math.round((1 - PRO_YEARLY.amount / (12 * PRO_MONTHLY.amount)) * 100);
      expect(pro.querySelector("[data-testid=plan-save]")?.textContent, lang).toContain(`${saving}%`);
      // every item each plan lists is on the page, in parts/pricing's order, each with its icon, as a list
      const items = (plan: Element) => [...plan.querySelectorAll("ul[role=list] > li")];
      expect(items(free).map((li) => li.textContent), lang).toEqual(FREE_POINTS.map(([id]) => copy.pricing.free.points[id]));
      expect(items(pro).map((li) => li.textContent), lang).toEqual(PRO_POINTS.map(([id]) => copy.pricing.pro.points[id].replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")));
      for (const li of [...items(free), ...items(pro)]) expect(li.querySelector("svg"), li.textContent!).not.toBeNull();
      expect(items(pro)[0]?.textContent, lang).toBe(lang === "es" ? "Todo lo de Gratis" : "Everything in Free");
      // both download (the twelfth round): the Mac's choice without the script (plan 359: Apple chip or Intel; client.ts
      // swaps in the visitor's computer: Linux's link, hidden until then), the other computer's just below; the line under
      // Pro's button says it's bought in the app, the guarantee its own line
      const [mac, intel, linux] = lang === "es" ? ["/download/mac?lang=es", "/download/mac-intel?lang=es", "/es/download/linux/"] : ["/download/mac", "/download/mac-intel", "/download/linux/"];
      for (const plan of [free, pro]) {
        const chooser = plan.querySelector("details[data-get=mac]")!;
        expect([...chooser.querySelectorAll(".site-mac-panel a")].map((a) => a.getAttribute("href")), `${lang} ${design}`).toEqual([mac, intel]);
        expect(chooser.querySelector("summary")?.textContent, `${lang} ${design}`).toBe(plan === free ? copy.pricing.free.cta : copy.pricing.pro.cta);
        const get = plan.querySelector("a[data-get=primary]")!;
        expect(get.hasAttribute("hidden"), `${lang} ${design}`).toBe(true);
        const other = plan.querySelector("a[data-get=other]")!;
        expect([get.getAttribute("href"), get.getAttribute("data-linux"), other.getAttribute("href"), other.getAttribute("data-mac")], `${lang} ${design}`).toEqual([linux, linux, linux, "#download"]);
        expect(other.textContent, `${lang} ${design}`).toBe(copy.pricing.pro.alsoLinux);
        expect(plan.querySelector('a[href^="#"]'), `${lang} ${design}`).toBeNull();
      }
      expect(pro.querySelector("[data-testid=pro-terms]")?.textContent, lang).toContain(lang === "es" ? "Se contrata en la app" : "Subscribe in the app");
      const guarantee = pro.querySelector("[data-testid=pro-guarantee]")!;
      expect([guarantee.textContent, guarantee.className.includes("whitespace-nowrap")], lang).toEqual([lang === "es" ? "Garantía de devolución de 14 días" : "14-day money-back guarantee", true]);
      expect([...pro.querySelectorAll("a")].map((a) => a.getAttribute("href")), lang).toContain(lang === "es" ? "/es/terms/#refunds" : "/terms/#refunds");
      }
    // Codex review: the counts the site gives are the app's (it said twenty-two palettes when there were 24)
    const words: Record<number, [string, string]> = { 7: ["Seven", "Siete"], 26: ["Twenty-six", "Veintiséis"] };
    for (const [lang, i] of [["en", 0], ["es", 1]] as const) {
      expect(COPY[lang].features.themes.title, lang).toBe(lang === "es" ? `${words[DESIGN_IDS.length]![i]} diseños. ${words[BUILTIN_THEMES.length]![i]} paletas.` : `${words[DESIGN_IDS.length]![i]} designs. ${words[BUILTIN_THEMES.length]![i]} palettes.`);
    }
  });

  it("the Linux page has its own title and description, is indexed in each language, and its fallback page sends you to GitHub (plan 254)", () => {
    for (const lang of ["en", "es"] as const) {
      const path = lang === "es" ? "/es/download/linux/" : "/download/linux/";
      const route = routes().find((r) => r.path === path)!;
      expect(route.noindex, path).toBe(false);
      expect(route.alternate, path).toBe(lang === "es" ? "/download/linux/" : "/es/download/linux/");
      const { head, body } = render(route);
      const doc = new JSDOM(`<html><head>${head}</head><body>${body}</body></html>`).window.document;
      expect(doc.title).toBe(`${COPY[lang].pages.linux.title} · Terno`);
      expect(doc.querySelector('meta[name="description"]')?.getAttribute("content")).toBe(COPY[lang].pages.linux.description);
      const fallback = new JSDOM(render(routes().find((r) => r.path === (lang === "es" ? "/es/download/" : "/download/"))!).body).window.document;
      // every release, not the latest: the latest is the one a download just failed to find a file in
      expect(fallback.querySelector('a[href="https://github.com/luisiacc/terno/releases"]'), lang).not.toBeNull();
      expect(fallback.querySelector("form"), lang).toBeNull();
    }
  });

  it("Midnight's local card pictures where mail lives, in each language: the Mac and what it keeps, the mail servers, no server of Terno's", () => {
    // Midnight by name, in each language (the home routes, whatever design is live at /)
    for (const [path, copy] of [["/", COPY.en], ["/es/", COPY.es]] as const) {
      const page = new JSDOM(render({ ...routes().find((r) => r.path === path)!, design: "midnight" }).body).window.document;
      const card = [...page.querySelectorAll("article")].find((a) => a.querySelector("h3")?.textContent === copy.features.local.title)!;
      const map = card.querySelector("[data-local-map]")!;
      expect(map.getAttribute("aria-hidden"), path).toBe("true");
      const m = copy.features.local.map;
      for (const words of [m.computer, ...Object.values(m.kept), m.link, m.servers, m.providers, m.ours]) expect(map.textContent, `${path} ${words}`).toContain(words);
    }
  });

  it("a design that shows one part of the app shows a section picture of it, never a window moved behind a frame", () => {
    const parts: Record<string, string[]> = {
      "/designs/lumen/": ["archive", "find"],
      "/designs/midnight/": ["unified", "search", "filed", "palette", "snippets", "code", "shortcuts"],
      "/designs/letter/": [],
    };
    for (const [path, names] of Object.entries(parts)) {
      const page = new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;
      const used = [...new Set([...page.querySelectorAll('img[src*="-detail-"]')].map((i) => i.getAttribute("src")!.match(/\/shots\/(.+)-detail-/)![1]))];
      expect(used.sort(), path).toEqual([...names].sort());
      // the pictures framed by pixel offsets (plan 97) went stale whenever the app moved; none may come back
      expect(page.querySelectorAll('[class*="crop"]'), path).toHaveLength(0);
      // no picture is drawn wider than the screen on a phone (the owner: no phone crops): its phone width is a share of it
      for (const img of page.querySelectorAll("img[sizes]")) expect(img.getAttribute("sizes")!.split(", ").at(-1), `${path} ${img.getAttribute("src")}`).toMatch(/^([1-9]?\dvw|100vw|calc\(100vw - [\d.]+rem\))$/);
      // Midnight's designs grid: on a phone only Lumen's picture spans its two columns; the others ask for half the width
      if (path.includes("midnight")) for (const [, name] of DESIGN_SHOTS.slice(1)) for (const img of page.querySelectorAll(`img[src="/shots/${name}-light.webp"]`)) expect(img.getAttribute("sizes"), `${path} ${name}`).toMatch(/, 45vw$/);
    }
    // Midnight shows each of the app's designs (the owner: "there are more styles and palettes now"): the list that
    // renders them is checked against the app's own, so a design added to or left out of either fails here; the calm
    // page shows a few large instead (the twelfth round)
    expect(DESIGN_SHOTS.map(([d]) => d).sort()).toEqual([...DESIGN_IDS].sort());
    for (const path of ["/designs/midnight/"]) {
      const page = new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;
      for (const [, name] of DESIGN_SHOTS) for (const mode of ["light", "dark"]) expect(page.querySelector(`img[src="/shots/${name}-${mode}.webp"]`), `${path} ${name}`).not.toBeNull();
    }
    // each is a part of the window it was framed from when it was taken (the shortcuts sheet's taller one, the filed
    // newsletter's shorter one), in both modes
    const windows: Record<string, { width: number; height: number }> = { shortcuts: SHORTCUTS_WINDOW, filed: FILED_WINDOW };
    for (const name of Object.values(parts).flat()) {
      for (const mode of ["light", "dark"]) {
        const size = (shots as Record<string, { width: number; height: number }>)[`${name}-detail-${mode}`];
        const window = windows[name] ?? VIEWPORT;
        expect(size, `${name}-detail-${mode}`).toBeDefined();
        expect(size!.width <= window.width && size!.height <= window.height && size!.width * size!.height < window.width * window.height, name).toBe(true);
      }
    }
  });
});

describe("Terno Pro (plan 97), in Midnight", () => {
  const homes = MIDNIGHT_HOMES;
  const doc = (path: string) => new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;

  it("every home design has the section, its nav link, the six pictures with alt text, and no way to buy", () => {
    for (const route of homes) {
      const copy = COPY[route.lang];
      const page = new JSDOM(render(route).body).window.document;
      const pro = page.querySelector("section#pro")!;
      expect(pro, route.path).not.toBeNull();
      expect(page.querySelector('header a[href="#pro"]')?.textContent, route.path).toBe(copy.nav.pro);
      const title = page.getElementById(pro.getAttribute("aria-labelledby")!)!;
      expect(title.tagName).toBe("H2");
      // the owner: no label above the title ("they look very AI", 2026-11-30) and no header of Pro's own ("it just
      // says nothing", 2026-12-01): “What matters” opens the section, its title the section's first text
      expect(title.textContent).toBe(copy.whatMatters.title);
      expect(pro.textContent!.startsWith(copy.whatMatters.title), route.path).toBe(true);
      // Midnight leaves the price to Pricing: the own-key note closes the section with the way there, and only one
      // paragraph sits under the title (the owner: two in a row "looks weird")
      if (route.design === "midnight") {
        expect(pro.textContent, route.path).not.toContain(copy.pro.price);
        const ownKey = pro.querySelector("[data-testid=pro-own-key]")!;
        expect(ownKey.textContent, route.path).toContain(copy.pro.ownKey);
        expect(ownKey.querySelector('a[href="#pricing"]')?.textContent, route.path).toBe(copy.pro.seePricing);
        expect(page.getElementById("mn-pro")!.parentElement!.querySelectorAll("p"), route.path).toHaveLength(1);
      } else expect(pro.textContent).toContain(copy.pro.price);
      expect(pro.textContent).toContain(copy.pro.ownKey);
      for (const name of ["ai-reply", "ai-ask", "ai-followups", "ai-people", "ai-digest", "ai-summary"] as const) {
        const imgs = [...pro.querySelectorAll(`img[src^="/shots/${name}-"]`)];
        expect(imgs.map((i) => i.getAttribute("data-mode")), `${route.path} ${name}`).toEqual(["light", "dark"]);
        for (const img of imgs) expect(img.getAttribute("alt")).toBe(copy.alt[name]);
      }
      // the plan isn't sold yet (its features work on the user's own key): nothing to download, buy or start
      expect(pro.querySelectorAll('a[href^="/download"], form'), route.path).toHaveLength(0);
      expect([...pro.querySelectorAll("button")].every((b) => b.closest(".site-shot-tools")), route.path).toBe(true);
    }
  });

  it("the own-key note links to the privacy page's AI section, which exists in both languages", () => {
    for (const route of homes) {
      const privacy = route.lang === "es" ? "/es/privacy/" : "/privacy/";
      expect(new JSDOM(render(route).body).window.document.querySelector(`#pro a[href="${privacy}#ai"]`), route.path).not.toBeNull();
      expect(doc(privacy).querySelector("section#ai"), privacy).not.toBeNull();
    }
  });

  it("is in Spanish on /es/, and the honesty fixes are in both languages", () => {
    const es = new JSDOM(render(homeIn("es", "midnight")).body).window.document;
    expect(es.querySelector("#pro h2")?.textContent).toBe(COPY.es.whatMatters.title);
    expect(es.querySelector("#pro")!.textContent).not.toContain(COPY.en.whatMatters.body);
    expect(COPY.en.stats[1]!.label).toBe("Terno servers storing your mail");
    expect(COPY.en.features.local.body).toContain("syncs between your computer and your mail servers");
    expect(COPY.es.stats[1]!.label).toBe("servidores de Terno que guardan tu correo");
    for (const lang of LANGS) expect(COPY[lang].meta.description).toContain("Terno Pro");
  });
});

describe("People in Terno Pro (plan 288), in Midnight", () => {
  it("Midnight, in each language, shows People between the pairs, with its words and its own picture", () => {
    for (const lang of LANGS)
      for (const design of ["midnight"] as const) {
        const route = homeIn(lang, design);
        const pro = new JSDOM(render(route).body).window.document.querySelector("section#pro")!;
        const p = COPY[lang].pro;
        const where = `${lang} ${design}`;
        // the features in order, after “What matters”' own (its title is an h3 too)
        const titles = [p.reply, p.ask, p.followups, p.people, p.digest, p.summaries].map((f) => f.title);
        const h3s = [...pro.querySelectorAll("h3")].filter((h) => titles.includes(h.textContent!));
        expect(h3s.map((h) => h.textContent), where).toEqual(titles);
        expect(pro.querySelector("#what-matters")!.compareDocumentPosition(h3s[0]!) & 4, where).toBe(4);
        const [followups, people, digest] = [h3s[2]!, h3s[3]!, h3s[4]!];
        const between = (e: Element, from: Element, to: Element) => !!(from.compareDocumentPosition(e) & 4) && !!(e.compareDocumentPosition(to) & 4);
        // its body and three points between its title and the digest's (Lumen puts its picture above the title)
        const texts = [...pro.querySelectorAll("p, li")];
        for (const words of [p.people.body, ...p.people.points]) {
          const at = texts.filter((e) => e.textContent === words);
          expect(at, `${where} ${words}`).toHaveLength(1);
          expect(between(at[0]!, people, digest), `${where} ${words}`).toBe(true);
        }
        // one picture, light and dark, between Follow-ups' title and the digest's, wide and whole
        const imgs = [...pro.querySelectorAll('img[src^="/shots/ai-people-"]')];
        expect(imgs.map((i) => i.getAttribute("data-mode")), where).toEqual(["light", "dark"]);
        for (const img of imgs) {
          expect(img.getAttribute("alt"), where).toBe(COPY[lang].alt["ai-people"]);
          expect(between(img, followups, digest), where).toBe(true);
          expect(img.closest(".site-pro-lead.site-pro-ai-people"), where).not.toBeNull();
        }
        // and it's People's own: no other feature's title or picture between it and People's title, either way round
        const [first, last] = people.compareDocumentPosition(imgs[0]!) & 4 ? [people, imgs[0]!] : [imgs[0]!, people];
        const others = [...pro.querySelectorAll("h3, img[data-mode=light]")].filter((e) => e !== people && e !== imgs[0]);
        expect(others.filter((e) => between(e, first, last)), where).toEqual([]);
      }
  });
});

describe("“What matters” (plan 224), in Midnight", () => {
  const homes = MIDNIGHT_HOMES;

  it("Midnight leads Terno Pro with it (it runs on AI): before the drafted reply, with its picture, benefits and Done", () => {
    for (const route of homes) {
      const copy = COPY[route.lang];
      const page = new JSDOM(render(route).body).window.document;
      const pro = page.querySelector("section#pro")!;
      const wm = pro.querySelector("#what-matters")!;
      expect(wm, route.path).not.toBeNull();
      // it opens Pro: its title is the section's (h2) and its benefits h3s, so the outline reads What matters › each
      const proTitle = page.getElementById(pro.getAttribute("aria-labelledby")!)!;
      expect(proTitle.tagName).toBe("H2");
      expect(wm.contains(proTitle), route.path).toBe(true);
      // before the drafted reply's title and picture
      const reply = [...pro.querySelectorAll("h3")].find((h) => h.textContent === copy.pro.reply.title)!;
      expect(wm.compareDocumentPosition(reply) & 4, route.path).toBe(4);
      expect(wm.compareDocumentPosition(pro.querySelector('img[src^="/shots/ai-reply-"]')!) & 4, route.path).toBe(4);
      expect(proTitle.textContent, route.path).toBe(copy.whatMatters.title);
      expect(wm.textContent, route.path).toContain(copy.whatMatters.name);
      const imgs = [...wm.querySelectorAll('img[src^="/shots/ai-what-matters-"]')];
      expect(imgs.map((i) => i.getAttribute("data-mode")), route.path).toEqual(["light", "dark"]);
      for (const img of imgs) expect(img.getAttribute("alt")).toBe(copy.alt["ai-what-matters"]);
      // each benefit, its line right under its title
      const benefits = Object.values(copy.whatMatters.benefits);
      const h3s = [...wm.querySelectorAll("h3")];
      expect(h3s.map((h) => h.textContent), route.path).toEqual(benefits.map((b) => b.title));
      for (const [i, h3] of h3s.entries()) expect(h3.nextElementSibling?.textContent, `${route.path} ${i}`).toBe(benefits[i]!.body);
      for (const text of [copy.whatMatters.body, copy.whatMatters.done, copy.whatMatters.foot]) expect(wm.textContent, route.path).toContain(text);
      // its section lives in Pro only; the hero names it in one link, above the title (the owner, 2026-11-23), and the header doesn't
      expect(page.querySelectorAll('img[src^="/shots/ai-what-matters-"]'), route.path).toHaveLength(2);
      expect(page.querySelectorAll('header a[href="#what-matters"]'), route.path).toHaveLength(0);
      const news = [...page.querySelectorAll('a[href="#what-matters"]')];
      expect(news, route.path).toHaveLength(1);
      expect(news[0]!.textContent, route.path).toBe(copy.hero.news.tag + copy.hero.news.text);
      expect(copy.hero.news.text, route.path).toContain(copy.whatMatters.name);
      const h1 = page.querySelector("h1")!;
      expect(news[0]!.compareDocumentPosition(h1) & 4, route.path).toBe(4);
      expect(h1.compareDocumentPosition(pro) & 4, route.path).toBe(4);
    }
  });

  it("Midnight's hero subtitle ends with the AI, without promising a plan on sale", () => {
    for (const route of homes) {
      const copy = COPY[route.lang];
      const page = new JSDOM(render(route).body).window.document;
      expect([...page.querySelectorAll("p")].some((p) => p.textContent === copy.hero.subtitle), route.path).toBe(true);
      expect(copy.hero.subtitle, route.path).toMatch(route.lang === "en" ? /Turn on AI, .+\.$/ : /Activa la IA, .+\.$/);
    }
    for (const lang of ["en", "es"] as const) expect(JSON.stringify(COPY[lang].hero)).not.toMatch(/Pro|\$|US\$/);
  });

  it("names the view as the app does, and nothing promises the old Today", () => {
    for (const lang of ["en", "es"] as const) {
      const c = COPY[lang];
      expect(c.whatMatters.name).toBe(lang === "en" ? "What matters" : "Lo importante");
      expect(c.meta.description).toContain(lang === "en" ? "“What matters”" : "«Lo importante»");
      expect(JSON.stringify(c)).not.toMatch(/Twelve at most|Doce como máximo|ai-today/);
    }
  });
});

describe("AI agents over MCP (plan 97), in Midnight", () => {
  const homes = MIDNIGHT_HOMES;

  it("Midnight shows it in its language: the heading, the real tool, the example, and a link to the privacy page's section on agents", () => {
    for (const route of homes) {
      const copy = COPY[route.lang];
      const page = new JSDOM(render(route).body).window.document;
      const heading = [...page.querySelectorAll("h2, h3")].find((h) => h.textContent === copy.features.agents.title);
      expect(heading, route.path).toBeDefined();
      const section = heading!.closest("section, article")!;
      const text = section.textContent!;
      expect(text).toContain(copy.features.agents.body);
      expect(text).toContain("terno · search_emails");
      for (const line of [copy.features.agents.demo.ask, copy.features.agents.demo.answer]) expect(text).toContain(line);
      const privacy = route.lang === "es" ? "/es/privacy/" : "/privacy/";
      expect(section.querySelector(`a[href="${privacy}#agents"]`), route.path).not.toBeNull();
      expect(new JSDOM(render(routes().find((r) => r.path === privacy)!).body).window.document.querySelector("section#agents"), privacy).not.toBeNull();
    }
  });

  it("promises only what the connector is: a local (stdio) MCP server, for apps on the same computer (Codex review)", () => {
    expect(COPY.en.features.agents.body).toContain("on your computer that runs local MCP servers");
    expect(COPY.es.features.agents.body).toContain("de tu ordenador que use servidores MCP locales");
    for (const lang of ["en", "es"] as const) expect(JSON.stringify(COPY[lang].features.agents)).not.toMatch(/any (app|MCP)|cualquier app/);
  });

  it("is in Spanish on /es/", () => {
    const es = new JSDOM(render(homeIn("es", "midnight")).body).window.document;
    expect(es.body.textContent).toContain(COPY.es.features.agents.demo.ask);
    expect(es.body.textContent).not.toContain(COPY.en.features.agents.demo.ask);
  });
});

describe("the main design", () => {
  it("/ and /es/ render SITE_DESIGN, one of the calm page's designs (plan 341)", () => {
    expect(CALM_DESIGNS).toContain(SITE_DESIGN);
    for (const path of ["/", "/es/"]) expect(render(routes().find((r) => r.path === path)!).design, path).toBe(SITE_DESIGN);
  });
});

describe("the privacy policy", () => {
  const page = (path: string) => new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;

  it("has Google's Limited Use statement, linked to the User Data Policy, in both languages (OAuth verification)", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const google = page(path).querySelector("section#google")!;
      expect(google.querySelector('a[href="https://developers.google.com/terms/api-services-user-data-policy"]')).not.toBeNull();
      expect(google.querySelector('a[href="https://myaccount.google.com/permissions"]')).not.toBeNull();
      expect(google.querySelector("code")?.textContent).toBe("gmail.modify");
    }
    expect(page("/privacy/").querySelector("section#google")!.textContent).toContain("will adhere to the Google API Services User Data Policy, including the Limited Use requirements");
  });

  it("plans 258, 475 and 533: when the calendar is asked for, mail sign-in unchanged, no contacts or photos", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const doc = page(path);
      const google = doc.querySelector("section#google")!;
      expect(google.querySelectorAll("ul > li")).toHaveLength(2);
      expect([...google.querySelectorAll("code")].map((el) => el.textContent)).toEqual(["gmail.modify", "calendar.calendarlist.readonly", "calendar.events", "calendar.events.freebusy"]);
      expect(google.textContent).toContain(path === "/privacy/" ? "If you connect Google Calendar, or choose Email + Calendar" : "Si conectas Google Calendar, o eliges Correo + Calendario");
      expect(doc.body.textContent).toContain("Calendars.ReadWrite");
      expect(doc.body.textContent).not.toMatch(/your contacts|contacts’|other contacts|tus contactos|otros contactos|People API|Photos from Google|Fotos de Google/i);
    }
  });

  it("plan 363: the website section says downloads are counted, apart and without anything that tells people apart; dated", () => {
    for (const [path, counts, nothing, date] of [
      ["/privacy/", /counts downloads.*a bot’s.*three separate counts for that file.*not your IP address.*The Terno app itself counts nothing/s, /no analytics/i, "Last updated: December 29, 2026"],
      ["/es/privacy/", /Cuenta las descargas.*de un bot.*tres cuentas separadas de ese archivo.*ni tu dirección IP.*La app Terno en sí no cuenta nada/s, /ni analítica/i, "Última actualización: 29 de diciembre de 2026"],
    ] as const) {
      const site = page(path).querySelector("section#site")!.textContent!;
      expect(site).toMatch(counts);
      expect(site).not.toMatch(nothing);
      expect(page(path).body.textContent).toContain(date);
    }
  });

  it("plan 503: the website section says page views are counted, by whom and with what; the app's promise stands", () => {
    for (const [path, views, gone, app] of [
      ["/privacy/", /no cookies.*only one script that isn’t ours: Cloudflare Web Analytics, which counts page views\..*the page’s address.*your country, browser, operating system.*keeps these reports for seven days.*We see totals.*is stored with those counts: not your IP address/s, /no tracking|no third-party/i, "There are no analytics and no tracking."],
      ["/es/privacy/", /No tiene cookies.*solo un script que no es nuestro: Cloudflare Web Analytics, que cuenta las páginas vistas\..*la dirección de la página.*tu país, navegador, sistema operativo.*guarda estos informes siete días.*vemos totales.*Con esas cuentas no se guarda nada/s, /ni seguimiento|de terceros/i, "No hay analítica ni rastreo."],
    ] as const) {
      const site = page(path).querySelector("section#site")!.textContent!;
      expect(site).toMatch(views);
      expect(site).not.toMatch(gone);
      expect(page(path).querySelector("section#on-your-computer")!.textContent).toContain(app);
    }
  });

  it("plan 328: Photos from Contacts is named where your mail stays: read on the Mac, kept in memory, sent nowhere", () => {
    for (const [path, words] of [["/privacy/", /Photos from Contacts.*only in memory.*never sends them anywhere/s], ["/es/privacy/", /Fotos de Contactos.*Solo las guarda en memoria.*nunca las envía/s]] as const) {
      expect(page(path).querySelector("section#on-your-computer")!.textContent).toMatch(words);
    }
  });

  it("the owner (2026-11-30): Terno Pro's server is in the policy: the Google section no longer says nothing reaches us, and Pro's section names every provider the relay sends to, in either language", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const doc = page(path);
      expect(doc.querySelector("section#google")!.textContent).not.toMatch(/never sent to us|nunca se nos envían/);
      expect(doc.querySelector("section#on-your-computer")!.textContent).not.toMatch(/We have no server|No tenemos ningún servidor/);
      const pro = doc.querySelector("section#pro")!.textContent!;
      for (const provider of ["Anthropic", "OpenAI", "TypeSafe AI", "Creem", "Sentry", "Cloudflare"]) expect(pro, `${path} ${provider}`).toContain(provider);
      expect(pro).toContain("cloud.terno.app");
    }
    // the owner (2026-11-30): Pro is on sale once this ships, so nothing says it isn't
    for (const lang of ["en", "es"] as const) expect(JSON.stringify([COPY[lang].pro, COPY[lang].pages])).not.toMatch(/on sale|coming soon|Planned:|a la venta|próximamente|Previsto:/i);
  });

  it("plan 582, Google's review: a section on whom Google user data is shared with, every recipient named, and one on how it's protected, in both languages", () => {
    for (const [path, never, database, tests] of [
      ["/privacy/", "never used to create, train or improve general (non-personalized) AI or machine learning models", "Terno doesn’t encrypt that database itself", "private testing"],
      ["/es/privacy/", "nunca se usan para crear, entrenar o mejorar modelos generales (no personalizados) de IA o de aprendizaje automático", "Terno no cifra esa base de datos por sí mismo", "pruebas privadas"],
    ] as const) {
      const doc = page(path);
      const sharing = doc.querySelector("section#sharing")!.textContent!;
      for (const who of ["Gmail", "Google Calendar", "Anthropic", "OpenAI", "TypeSafe AI", "cloud.terno.app", "Cloudflare", "Claude", "Apple", "OpenRouter", "SMTP2GO", "Microsoft"]) expect(sharing, `${path} ${who}`).toContain(who);
      expect(sharing).toContain(never);
      const security = doc.querySelector("section#security")!.textContent!;
      for (const what of ["HTTPS", "TLS", "AES-256", "FileVault", "CASA", "TypeSafe AI"]) expect(security, `${path} ${what}`).toContain(what);
      expect(security).toContain(database);
      // Google's section points at both
      for (const id of ["sharing", "security"]) expect(doc.querySelector(`section#google a[href="#${id}"]`), `${path} ${id}`).not.toBeNull();
      expect(doc.querySelector("section#who")!.textContent).toContain(tests);
    }
  });

  it("plan 582: what devices share through our server is said, encrypted, with how long it stays; nothing says the server holds none of it", () => {
    for (const [path, encrypted, days, old] of [
      ["/privacy/", /two or more devices.*AI’s answers about your mail.*signatures.*send later, with their attachments.*end to end.*a key our server never gets/s, /35 days.*120 days.*30 days.*180 days/s, /never on our servers|our server keeps none of them|That server never stores your mail\.|No Terno server stores your mail/],
      ["/es/privacy/", /dos o más dispositivos.*respuestas de la IA sobre tu correo.*firmas.*enviar más tarde, con sus adjuntos.*extremo a extremo.*una clave que nuestro servidor nunca recibe/s, /35 días.*120 días.*30 días.*180 días/s, /nunca en nuestros servidores|no guarda ninguna|Ese servidor nunca guarda tu correo\.|Ningún servidor de Terno guarda tu correo/],
    ] as const) {
      const doc = page(path);
      const pro = doc.querySelector("section#pro")!.textContent!;
      expect(pro).toMatch(encrypted);
      expect(pro).toMatch(days);
      expect(doc.body.textContent).not.toMatch(old);
    }
  });

  it("plan 582, Codex's review: what runs on its own or is kept is said: files you're asked for, Ask's tasks, learning on the device, who can see a Pro account, iCloud's backup", () => {
    for (const [path, files, tasks, learns, staff, backup] of [
      ["/privacy/", /Files you’re asked for.*up to 20 files.*TypeSafe AI/s, /to OpenAI for what you ask Ask your mail to do.*to TypeSafe AI for sorting into categories and for files/s, "learn from how you file your mail", "can see your Pro account: its email address", "iCloud"],
      ["/es/privacy/", /Archivos que te piden.*hasta 20 archivos.*TypeSafe AI/s, /a OpenAI para lo que pides hacer a Pregunta a tu correo.*a TypeSafe AI para clasificar en categorías y para los archivos/s, "aprende de cómo ordenas tu correo", "puede ver tu cuenta de Pro: su dirección de correo", "iCloud"],
    ] as const) {
      const doc = page(path);
      const text = (id: string) => doc.querySelector(`section#${id}`)!.textContent!;
      expect(text("ai")).toMatch(files);
      expect(text("pro")).toMatch(tasks);
      expect(text("sharing")).toContain(learns);
      expect(text("security")).toContain(staff);
      expect(text("who")).toContain(backup);
      // a server of your own may be plain http, so encryption isn't promised for it
      expect(text("security")).toContain("http://");
    }
  });

  it("every in-page link lands on a section, and both languages use the same anchors", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const doc = page(path);
      const links = [...doc.querySelectorAll('a[href^="#"]')].map((a) => a.getAttribute("href")!.slice(1)).filter((id) => id !== "main");
      expect(links.length).toBeGreaterThan(COPY.en.pages.privacy.sections.length);
      for (const id of links) expect(doc.getElementById(id), id).not.toBeNull();
    }
    expect(COPY.es.pages.privacy.sections.map((s) => s.id)).toEqual(COPY.en.pages.privacy.sections.map((s) => s.id));
  });

  it("states what the code does, not more (the review's corrections)", () => {
    const doc = page("/privacy/");
    const section = (id: string) => doc.getElementById(id)!.textContent!;
    // update checks run whatever the setting; only the download is a choice
    expect(section("connections")).not.toContain("you control");
    expect(section("connections")).toContain("every few hours");
    // plan 258: Terno asks Google for its profile and Gmail only; the profile picture isn't used
    expect(section("google")).toContain("not the picture");
    // plan 125: removal withdraws the grant
    expect(section("google")).toContain("withdraws Terno’s access at Google");
    // the connector is gated by a token file, not per app
    expect(section("agents")).toContain("key kept in your Terno folder");
    expect(section("agents")).not.toContain("set it up in");
    // reports carry coded breadcrumbs and device facts; "Always" sends without the preview, past unanswered ones too
    expect(section("errors")).toContain("the steps just before it");
    expect(section("errors")).toContain("Always, which sends each report without asking");
    expect(section("errors")).toContain("a random ID for that run of Terno");
    // plan 255: there is no copy of the mailbox before an update, so none outlives a removed account
    expect(section("delete")).not.toMatch(/copy|backup/i);
    // the key goes to its provider with each request; the work is split only between Claude and OpenAI, when chosen
    expect(section("ai")).toContain("is sent only to that provider");
    expect(section("ai")).toContain("If you choose Anthropic or OpenAI and save a key for both");
    // the connector is a Mac and Linux one (a shell launcher and a Unix socket), and Terno runs on nothing else
    expect(section("agents")).toContain("On a Mac and on Linux, Terno includes a connector (MCP)");
    expect(section("agents")).not.toContain("Windows");
  });

  it("the contact is a mailbox Google's consent screen can also use (plan 124)", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const link = page(path).querySelector<HTMLAnchorElement>("#contact a[href^='mailto:']")!;
      expect(link.getAttribute("href")).toBe("mailto:privacy@terno.app");
      expect(link.textContent).toBe("privacy@terno.app");
    }
  });

  it("no mark is left as literal text", () => {
    for (const path of ["/privacy/", "/es/privacy/"]) {
      const text = page(path).querySelector("main")!.textContent!;
      expect(text).not.toMatch(/\*\*|`|\]\(/);
    }
  });

  it("every home design links to it", () => {
    for (const route of routes().filter((r) => r.page === "home")) {
      const privacy = route.lang === "es" ? "/es/privacy/" : "/privacy/";
      expect(new JSDOM(render(route).body).window.document.querySelector(`a[href="${privacy}"]`), route.path).not.toBeNull();
    }
  });
});

describe("the calm page (plan 341), in Letter and Lumen", () => {
  const page = (lang: (typeof LANGS)[number], design: (typeof CALM_DESIGNS)[number]) => new JSDOM(render(homeIn(lang, design)).body).window.document;
  const after = (a: Element, b: Element) => !!(a.compareDocumentPosition(b) & 4);
  const heading = (doc: Document, text: string, tag = "h2, h3") => [...doc.querySelectorAll(tag)].find((h) => h.textContent === text);
  const waitlist = (lang: string) => (lang === "es" ? "/es/waitlist/" : "/waitlist/");

  it("keeps the tour in each design’s reading order and offers downloads in both languages", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const c = COPY[lang].calm;
        const doc = page(lang, design);
        const where = `${lang} ${design}`;
        const h1 = doc.querySelector("h1")!;
        const lead = COPY[lang].horizon;
        expect(h1.textContent, where).toBe(design === "letter" ? `${lead.title} ${lead.emphasis}` : c.hero.title);
        const order = design === "letter" ? [
          h1, doc.querySelector("[data-testid=hero-shot]")!, doc.getElementById("providers-title")!,
          ...["wm", "replies", "promises", "ask", "people", "trust", "free", "everyday", "agents", "pricing", "faq", "closing"].map(id => doc.getElementById(id + "-title")!),
        ] : [
          h1,
          doc.querySelector("[data-testid=hero-shot]")!,
          ...CALM_EARLY.map((r) => heading(doc, c.reasons[r.id].title, "h2")!),
          doc.getElementById("what-matters")!,
          heading(doc, c.trust.title, "h2")!,
          ...CALM_AI.map((r) => heading(doc, c.reasons[r.id].title, "h2")!),
          heading(doc, c.free.title, "h2")!,
          ...CALM_FREE.map((r) => heading(doc, c.reasons[r.id].title, "h2")!),
          doc.getElementById("pricing")!,
          heading(doc, c.closing.title, "h2")!,
        ];
        for (const [i, el] of order.entries()) expect(el, `${where} #${i}`).toBeTruthy();
        for (let i = 1; i < order.length; i++) expect(after(order[i - 1]!, order[i]!), `${where} #${i}`).toBe(true);
        expect(CALM_EARLY.map((r) => r.id)).toEqual(["search", "agents"]);
        expect(CALM_AI.map((r) => r.id)).toEqual(["promises", "replies", "people", "ask"]);
        expect(CALM_FREE.map((r) => r.id)).toEqual(["archive"]);
        // no standalone "trying it" part (the thirteenth round: the hero says it)
        expect(doc.getElementById("try-title"), where).toBeNull();
        expect(doc.getElementById("what-matters")!.querySelector("h2")?.textContent, where).toBe(c.problem.title);
        // the hero: its words, the two downloads (Mac first), then two short lines: trying it beside your app with what it
        // works with; what's free and what's Pro, with pricing and Windows' waitlist (its own page)
        expect([...doc.querySelectorAll("p")].some((p) => p.textContent === (design === "letter" ? lead.subtitle : c.hero.subtitle)), where).toBe(true);
        const [mac, intel, linux] = [lang === "es" ? "/download/mac?lang=es" : "/download/mac", lang === "es" ? "/download/mac-intel?lang=es" : "/download/mac-intel", lang === "es" ? "/es/download/linux/" : "/download/linux/"];
        // every place to download: the hero's and the closing's (the thirteenth round: none halfway); on a phone only the
        // link to copy (its own page's), the desktop buttons in a block a phone hides once the script can copy
        for (const id of ["download", CLOSING_DOWNLOAD]) {
          const block = doc.getElementById(id)!;
          expect(block.hasAttribute("data-downloads"), `${where} ${id}`).toBe(true);
          // each computer's main button (the Mac's a choice of two), then the same in the "Other systems" menu
          expect([...block.querySelectorAll("a")].map((a) => a.getAttribute("href")), `${where} ${id}`).toEqual([mac, intel, linux, mac, intel, linux]);
          const phone = block.querySelector("[data-testid=phone-get]")!;
          expect([phone.textContent?.startsWith(c.phone.lead), phone.querySelector("button[data-copy]")?.getAttribute("data-copy"), after(phone, block.querySelector("a")!)], `${where} ${id}`).toEqual([true, `https://terno.app${lang === "es" ? "/es/" : "/"}`, true]);
          expect(block.querySelector("a")!.closest(".site-desktop-get"), `${where} ${id}`).not.toBeNull();
        }
        expect(doc.querySelectorAll("[data-downloads]"), where).toHaveLength(2);
        const tryIt = doc.querySelector("[data-testid=hero-try]")!;
        const pro = doc.querySelector("[data-testid=hero-pro]")!;
        expect(tryIt.textContent, where).toBe(design === "letter" ? lead.keep : c.hero.tryIt);
        if (design === "letter") {
          expect([...doc.querySelectorAll(".horizon-providers li")].map(li => li.textContent)).toEqual(["Gmail", "Outlook", "iCloud", "IMAP"]);
          expect(doc.querySelector("#closing-title")?.textContent).toBe(lead.closing + " " + lead.emphasis);
          expect(doc.querySelector(".horizon-closing p")?.textContent).toBe(lead.platformsWithoutWindows);
        }
        expect(pro.textContent, where).toBe(`${c.hero.note} ${COPY[lang].pro.seePricing} · ${c.hero.windows}`);
        expect([...pro.querySelectorAll("a")].map((a) => a.getAttribute("href")), where).toEqual(["#pricing", waitlist(lang)]);
        // two lines under the buttons, no more
        const under = [...doc.getElementById("download")!.parentElement!.querySelectorAll(":scope > p")].filter((p) => after(doc.getElementById("download")!, p) && after(p, doc.querySelector(design === "letter" ? "#features" : "[data-testid=hero-shot]")!));
        expect(under, where).toEqual(design === "letter" ? [pro] : [tryIt, pro]);
        expect(doc.body.textContent, where).toContain(c.hero.note);
        // Windows' waitlist is its own page: the hero and the closing link there, and the home page has no waitlist section
        expect(doc.getElementById("waitlist"), where).toBeNull();
        expect(doc.querySelectorAll('a[href="#waitlist"]'), where).toHaveLength(0);
        // (the hero, the questions' platforms answer and the closing)
        expect([...doc.querySelectorAll(`main a[href="${waitlist(lang)}"]`)].length, where).toBe(3);
        // the header (the owner, plan 341): Pricing, the questions, Privacy, the code on GitHub (a named icon), Download, and
        // no language link (the footer has it); no Pro or “What matters” links, no “New” link above the title
        expect([...doc.querySelectorAll("header a")].map((a) => a.getAttribute("href")), where).toEqual(["#main", lang === "es" ? "/es/" : "/", ...(design === "letter" ? ["#features"] : []), "#pricing", "#faq", lang === "es" ? "/es/privacy/" : "/privacy/", GITHUB, "#download"]);
        expect(doc.querySelector(`header a[href="${GITHUB}"]`)?.getAttribute("aria-label"), where).toBe(COPY[lang].nav.sourceOnGithub);
        expect(doc.querySelectorAll("header [hreflang], header [lang]"), where).toHaveLength(0);
        expect(doc.querySelector(`footer a[href="${COPY[lang].nav.languageHref}"]`)?.getAttribute("hreflang"), where).toBe(lang === "es" ? "en" : "es");
        expect(doc.getElementById("faq")?.querySelector("h2")?.textContent, where).toBe(COPY[lang].faq.title);
        // its Download goes to the downloads nearest what's on screen (client.ts), the hero's without the script
        expect(doc.querySelector('header a[href="#download"]')?.hasAttribute("data-nearest"), where).toBe(true);
        expect(doc.querySelectorAll('a[href="#pro"]'), where).toHaveLength(0);
        expect(doc.querySelectorAll('a[href="#what-matters"]'), where).toHaveLength(design === "letter" ? 1 : 0);
      }
  });

  it("picture, short text, picture: between two pictures, past the hero and up to pricing, one title, two paragraphs and a sentence or two at most; who can read your mail is the one block allowed its three short rows", () => {
    // what a reader meets between pictures: titles, paragraphs and words (a picture's own tools and captions aside); a
    // part's paragraphs are its words and, at most, its Terno Pro note or a line of links. Trust's three rows (the owner:
    // what syncing, Pro's AI and agents each read) are its own list, with a word count of their own
    const [MAX_WORDS, MAX_PARAGRAPHS, TRUST_WORDS] = [48, 2, 105];
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const doc = page(lang, design);
        if (design === "letter") {
          const tools = [...doc.querySelectorAll(".horizon-everyday li")];
          expect(tools.map(li => li.querySelector("h3")?.textContent)).toEqual(Object.values(COPY[lang].horizon.tools).map(item => item.title));
          expect(tools).toHaveLength(6);
          expect(doc.getElementById("search-title")?.nextElementSibling?.textContent).toMatch(lang === "en" ? /synced mail/ : /correo sincronizado/);
          for (const section of doc.querySelectorAll("#features section")) {
            const body = section.querySelector(".horizon-copy");
            if (body) expect(body.textContent!.split(/\s+/).length).toBeLessThanOrEqual(MAX_WORDS);
          }
          continue;
        }
        const main = doc.querySelector("main")!;
        const stop = doc.getElementById("pricing")!;
        // a picture is a shot's light image; the free app's looks are one picture
        // (and a drawing, the AI tools' connector, is one picture: its few words are its own, not text between pictures)
        const pictures = [...main.querySelectorAll("[data-shot] img[data-mode=light], [data-illustration]")].filter((img) => after(img, stop) && !img.closest("li:not(:first-child)"));
        expect(pictures.length, `${lang} ${design}`).toBeGreaterThanOrEqual(12);
        const walker = doc.createTreeWalker(main, 4);
        const texts: Node[] = [];
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          // a place to download is buttons, not words to read (the twelfth round's quiet one sits between two pictures)
          if (n.parentElement!.closest("[data-shot], figcaption, [data-downloads], [data-illustration], .horizon-setup") || !n.textContent!.trim()) continue;
          texts.push(n);
        }
        const trustRows = doc.querySelector("[data-testid=trust-rows]")!;
        // every gap, the last one up to pricing included
        const ends = [...pictures, stop];
        for (let i = 1; i < ends.length; i++) {
          const [a, b] = [ends[i - 1]!, ends[i]!];
          const words = texts.filter((n) => after(a, n.parentElement!) && after(n.parentElement!, b));
          const titles = new Set(words.map((n) => n.parentElement!.closest("h2, h3")).filter(Boolean));
          const paragraphs = new Set(words.map((n) => n.parentElement!.closest("p")).filter(Boolean));
          const count = words.map((n) => n.textContent!.trim()).join(" ").split(/\s+/).filter(Boolean).length;
          const trust = after(a, trustRows) && after(trustRows, b);
          const where = `${lang} ${design} before ${b.getAttribute("src") ?? b.id}`;
          expect(titles.size, where).toBeLessThanOrEqual(1);
          expect(paragraphs.size, where).toBeLessThanOrEqual(MAX_PARAGRAPHS);
          expect(count, where).toBeLessThanOrEqual(trust ? TRUST_WORDS : MAX_WORDS);
        }
      }
  });

  it("each part: its title, its words right under it, and its own real pictures (light and dark) with no other title or picture between them; each AI part then says it's Terno Pro's", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const c = COPY[lang].calm;
        const doc = page(lang, design);
        const wm = doc.getElementById("what-matters")!;
        // every part a section of its own (an h2, set as a part's title); the AI's after who can read your mail (the twelfth round)
        // a drawn part (the AI tools' connector) has its drawing where a picture would be, and no picture
        const freePart = (r: { id: keyof typeof c.reasons } & ({ shot: string } | { art: string })) => ({ id: r.id, shots: ("shot" in r ? [r.shot] : []) as readonly string[], art: "art" in r ? r.art : undefined, ai: false });
        const aiParts = CALM_AI.map(({ id, shots }) => {
          const recording = design === "letter" && (id === "replies" || id === "ask");
          return { id, shots: recording ? [id === "replies" ? "demo-draft" : "demo-ask"] : shots, art: undefined, ai: true };
        });
        const parts = design === "letter"
          ? [...(["replies", "promises", "ask", "people"] as const).map(id => aiParts.find(part => part.id === id)!), freePart(CALM_EARLY[1])]
          : [...CALM_EARLY.map(freePart), ...aiParts, ...CALM_FREE.map(freePart)];
        const titles = parts.map(r => heading(doc, design === "letter" && r.ai
          ? COPY[lang].horizon.headings[r.id as keyof typeof COPY.en.horizon.headings] : c.reasons[r.id].title, "h2")!);
        for (const [i, r] of parts.entries()) {
          const where = `${lang} ${design} ${r.id}`;
          const title = titles[i]!;
          expect(title, where).toBeTruthy();
          const body = title.nextElementSibling!;
          expect(body.textContent, where).toBe(c.reasons[r.id].body);
          expect(wm.contains(title), where).toBe(false);
          // the quiet Terno Pro note, right under an AI part's words; none under the free app's
          if (r.ai) expect([body.nextElementSibling?.getAttribute("data-testid"), body.nextElementSibling?.textContent], where).toEqual(["part-pro", c.pro]);
          else expect(title.closest("section")!.querySelector("[data-testid=part-pro]"), where).toBeNull();
          expect(title.closest("section")?.getAttribute("aria-labelledby"), where).toBe(title.id);
          if (i) expect(after(titles[i - 1]!, title), where).toBe(true);
          if (r.art) {
            const art = title.closest("section")!.querySelectorAll(`[data-illustration="${r.art}"]`);
            expect(art, where).toHaveLength(1);
            expect(title.closest("section")!.querySelectorAll("img"), where).toHaveLength(0);
          }
          for (const [k, shot] of r.shots.entries()) {
            const imgs = [...doc.querySelectorAll(`img[src^="/shots/${shot}-"]`)];
            expect(imgs.map((img) => img.getAttribute("data-mode")), `${where} ${shot}`).toEqual(["light", "dark"]);
            for (const img of imgs) expect(img.getAttribute("alt"), `${where} ${shot}`).toBe(COPY[lang].alt[shot as keyof typeof COPY.en.alt]);
            expect(title.closest("section")!.contains(imgs[0]!), `${where} ${shot}`).toBe(true);
            // the part's pictures follow its words, one after another, with no title or other picture between
            const before = k ? doc.querySelector(`img[src^="/shots/${r.shots[k - 1]}-"]`)! : title;
            const between = [...doc.querySelectorAll("h2, h3, img[data-mode=light]")].filter((e) => e !== before && e !== imgs[0] && after(before, e) && after(e, imgs[0]!));
            expect(between, `${where} ${shot}`).toEqual([]);
          }
        }
        expect(c.pro, lang).toContain("Terno Pro");
        // “What matters”' own picture is in its section, after the free wins and before the AI's parts, and once
        const shot = wm.querySelectorAll(`img[src^="/shots/${CALM_WM.front}-"]`);
        expect([...shot].map((i) => i.getAttribute("data-mode")), `${lang} ${design}`).toEqual(["light", "dark"]);
        if (design === "letter") expect(after(shot[0]!, titles[0]!)).toBe(true);
        else expect([after(titles[CALM_EARLY.length - 1]!, shot[0]!), after(shot[0]!, titles[CALM_EARLY.length]!)], `${lang} ${design}`).toEqual([true, true]);
        expect(doc.querySelectorAll(`img[src^="/shots/${CALM_WM.front}-"]`), `${lang} ${design}`).toHaveLength(2);
        // the free app's break: its looks, large (two to a row on a desk), each named and started in its own mode
        const free = heading(doc, design === "letter" ? COPY[lang].horizon.personalize : c.free.title, "h2")!.closest("section")!;
        const looks = free.querySelector("[data-testid=looks]")!;
        if (design === "letter") {
          const links = [...looks.querySelectorAll<HTMLAnchorElement>("[data-theme-id]")];
          expect(links.map((a) => a.dataset.themeId).sort()).toEqual(BUILTIN_THEMES.map((t) => t.id).sort());
          expect(new Set(THEME_SLIDES.map((slide) => slide.design))).toEqual(new Set(DESIGN_IDS));
          let bytes = 0;
          for (const { id, mode } of BUILTIN_THEMES) {
            const link = links.find((a) => a.dataset.themeId === id)!;
            expect(link.title).toContain(COPY[lang].shot[mode]);
            expect(link.href).toMatch(new RegExp(`-${mode}@2x.webp$`));
            for (const path of [link.href, link.href.replace("@2x", ""), link.querySelector("img")!.src]) {
              const size = readFileSync(join(import.meta.dirname, "../public", path)).length;
              expect(size).toBeGreaterThan(0);
              if (path.endsWith("-preview.webp")) bytes += size;
            }
          }
          expect(bytes).toBeLessThan(250000);
        } else {
          expect(looks.querySelectorAll("li"), `${lang} ${design}`).toHaveLength(CALM_LOOKS.length);
          for (const { id, shot: name, mode } of CALM_LOOKS) {
            const img = looks.querySelector(`img[src="/shots/${name}-light.webp"]`)!;
            expect(img.closest("[data-shot]")?.getAttribute("data-show"), `${lang} ${design} ${name}`).toBe(mode);
            expect(img.getAttribute("sizes"), `${lang} ${design} ${name}`).toMatch(/^\(min-width: 11\d\dpx\) 5\d\dpx/);
            expect([...looks.querySelectorAll("figcaption")].some((f) => f.textContent === c.free.looks[id]), `${lang} ${design} ${id}`).toBe(true);
          }
        }
        // search's picture, a list pane, near its own size (the twelfth round: calmer, never blown up to the column)
        if (design === "lumen") expect(doc.querySelector('img[src^="/shots/find-detail-"]')!.closest(".lumen-card")!.className).toMatch(/max-w-\[4[04]0px\]/);
        // two designs in two themes, light and dark, beside the hero's Atelier
        expect(new Set(CALM_LOOKS.map((l) => l.mode))).toEqual(new Set(["light", "dark"]));
      }
  });

  it("says at “What matters” that it runs on AI with Terno Pro, linked to what AI sends; every AI picture is in “What matters”, who can read your mail or an AI part", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const c = COPY[lang].calm;
        const doc = page(lang, design);
        const wm = doc.getElementById("what-matters")!;
        const note = [...wm.querySelectorAll("p")].find((p) => p.textContent!.startsWith(c.problem.ai))!;
        expect(note, `${lang} ${design}`).toBeTruthy();
        expect(c.problem.ai, lang).toContain("Terno Pro");
        expect(note.querySelector("a")?.getAttribute("href"), `${lang} ${design}`).toBe(`${lang === "es" ? "/es" : ""}/privacy/#ai`);
        const picture = wm.querySelector(`img[src^="/shots/${CALM_WM.back}-"]`)!;
        expect([after(wm.querySelector("h2")!, note), after(note, picture)], `${lang} ${design}`).toEqual([true, true]);
        const trust = heading(doc, design === "letter" ? COPY[lang].horizon.privacy.title : c.trust.title, "h2")!.closest("section")!;
        const ai = CALM_AI.map((r) => heading(doc, design === "letter" ? COPY[lang].horizon.headings[r.id] : c.reasons[r.id].title, "h2")!.closest("section")!);
        for (const img of doc.querySelectorAll('main img[src^="/shots/ai-"], main img[src^="/shots/wm-"], main img[src^="/shots/people-"]')) expect([wm, trust, ...ai].some((s) => s.contains(img)), `${lang} ${design} ${img.getAttribute("src")}`).toBe(true);
      }
  });

  it("shows “What matters” and People as stages: a pane behind, the part the words are about in front, both at 3× and in both modes (plans 479, 482)", () => {
    const m = shots as Record<string, { width: number; height: number; x3?: boolean }>;
    const css = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");
    const stages = [
      { stage: "wm", layers: CALM_WM, section: (doc: Document) => doc.getElementById("what-matters")! },
      { stage: "people", layers: CALM_PEOPLE, section: (doc: Document, lang: (typeof LANGS)[number], design: string) => heading(doc, design === "letter" ? COPY[lang].horizon.headings.people : COPY[lang].calm.reasons.people.title, "h2")!.closest("section")! },
    ] as const;
    expect(stages.map((s) => s.stage).sort()).toEqual(Object.keys(STAGES).sort());
    for (const { stage, layers } of stages) {
      const g = STAGES[stage];
      for (const name of [layers.back, layers.front])
        for (const mode of ["light", "dark"]) {
          expect(m[`${name}-${mode}`]?.x3, `${name} ${mode}`).toBe(true);
          // every file a srcset or Enlarge can ask for is there, its width the manifest's at that scale (a WebP's VP8X
          // canvas: 24-bit width less one at byte 24)
          for (const [suffix, k] of [["", 1], ["@2x", 2], ["@3x", 3]] as const) {
            const file = readFileSync(join(import.meta.dirname, "../public/shots", `${name}-${mode}${suffix}.webp`));
            const width = file.toString("ascii", 12, 16) === "VP8X" ? file.readUIntLE(24, 3) + 1 : file.toString("ascii", 12, 16) === "VP8 " ? file.readUInt16LE(26) & 0x3fff : (file.readUInt32LE(21) & 0x3fff) + 1;
            expect(Math.abs(width - m[`${name}-${mode}`]!.width * k), `${name}-${mode}${suffix}`).toBeLessThanOrEqual(1);
          }
        }
      // styles.css draws each stage by STAGES (px over 11.6, in cqw), and the pane behind is its capture at the stage's scale
      const cqw = (px: number) => `${Number(((px / g.width) * 100).toFixed(2))}cqw`;
      expect(css, stage).toContain(`.shot-stage[data-stage="${stage}"] { aspect-ratio: ${g.width} / ${g.height}; }`);
      expect(css, stage).toContain(`[data-stage="${stage}"] > .shot-stage-back { left: ${cqw(g.back.left)}; top: ${cqw(g.back.top)}; width: ${cqw(g.back.width)}; }`);
      expect(css, stage).toContain(`[data-stage="${stage}"] > .shot-stage-front { right: ${cqw(g.front.right)}; top: ${cqw(g.front.top)}; width: ${cqw(g.front.width)}; }`);
      expect(g.back.width, stage).toBeCloseTo(m[`${layers.back}-light`]!.width * g.back.scale, 1);
      // the front ends above the stage's foot, and starts left of the pane's right edge (it lies over the pane)
      expect(g.front.top + (g.front.width * m[`${layers.front}-light`]!.height) / m[`${layers.front}-light`]!.width, stage).toBeLessThan(g.height - 24);
      expect(g.width - g.front.right - g.front.width, stage).toBeLessThan(g.back.left + g.back.width);
      for (const lang of LANGS)
        for (const design of CALM_DESIGNS) {
          const where = `${stage} ${lang} ${design}`;
          const doc = page(lang, design);
          const section = stages.find((s) => s.stage === stage)!.section(doc, lang, design);
          const figures = section.querySelectorAll("figure[data-stage]");
          expect(figures, where).toHaveLength(1);
          const figure = figures[0]!;
          expect(figure.getAttribute("data-stage"), where).toBe(stage);
          // the old window is gone: the stage's two layers are the section's only pictures
          expect(section.querySelectorAll("[data-shot]"), where).toHaveLength(2);
          expect(section.querySelector(".site-window"), where).toBeNull();
          const back = figure.querySelector(":scope > .shot-stage-back > [data-shot]")!;
          const front = figure.querySelector(":scope > .shot-stage-front > [data-shot]")!;
          for (const [layer, name] of [[back, layers.back], [front, layers.front]] as const) {
            const imgs = [...layer.querySelectorAll(":scope > img")];
            expect(imgs.map((i) => i.getAttribute("src")), `${where} ${name}`).toEqual([`/shots/${name}-light.webp`, `/shots/${name}-dark.webp`]);
            for (const img of imgs) {
              expect(img.getAttribute("alt"), `${where} ${name}`).toBe(COPY[lang].alt[name]);
              expect(img.getAttribute("srcset"), `${where} ${name}`).toContain("@3x.webp");
              // each layer asks for its own share of the stage, never the whole page's width
              expect(img.getAttribute("sizes"), `${where} ${name}`).toMatch(/^\(min-width: \d+px\) \d+px, /);
            }
          }
          // Horizon's tablet width (min(100% - 40px, 720px) from 900 px down) asks for the front at its share of 720
          const f = g.front.width / g.width;
          if (design === "letter") expect(front.querySelector("img")!.getAttribute("sizes"), where).toContain(`(min-width: 761px) ${Math.round(720 * f)}px, (min-width: 640px) calc((calc(100vw - 40px)) * ${f})`);
          // the back is behind (first in the page), the front read after it
          expect(after(back, front), where).toBe(true);
        }
    }
    for (const lang of LANGS) {
      // the fronts' alts say what they show alone (each is alone on a phone and in the lightbox)
      expect(COPY[lang].alt[CALM_WM.front], lang).toMatch(/\b3\b/);
      expect(COPY[lang].alt[CALM_WM.back], lang).toMatch(/\b43\b/);
      expect(COPY[lang].alt[CALM_PEOPLE.front], lang).toContain("Isabella Grant");
      expect(COPY[lang].alt[CALM_PEOPLE.back], lang).toContain("Isabella Grant");
    }
  });

  it("puts the recordings on a stage of their own: the card on the sky, its player over it, its caption under the stage, at the size it had (plan 482)", () => {
    const css = readFileSync(join(import.meta.dirname, "styles.css"), "utf8");
    expect(css).toContain(`.shot-stage-solo { padding: ${SOLO_PAD * 100}%; }`);
    for (const lang of LANGS) {
      const doc = page(lang, "letter");
      for (const name of ["demo-draft", "demo-ask"] as const) {
        const where = `${lang} ${name}`;
        const figure = doc.querySelector(`figure[data-recording=${name}]`)!;
        const stage = figure.querySelector(":scope > .shot-stage-solo[data-stage=solo]")!;
        expect(stage, where).not.toBeNull();
        const front = stage.querySelector(":scope > .shot-stage-front")!;
        // the picture, then the player and its midpoint over it, all inside the card
        expect([...front.children].map((e) => e.tagName.toLowerCase()), where).toEqual(["span", "span", "video"]);
        expect(front.querySelector(":scope > [data-shot] img")!.getAttribute("src"), where).toMatch(new RegExp(`^/shots/${name}-light\\.webp`));
        expect(stage.nextElementSibling?.tagName.toLowerCase(), where).toBe("figcaption");
        // at 1440 the card is 0.9 of the column's 669 px: the 603 px it was, within a pixel
        const sizes = front.querySelector("img")!.getAttribute("sizes")!;
        expect(sizes, where).toContain(`(min-width: 1319px) ${Math.round(669 * (1 - 2 * SOLO_PAD))}px`);
        expect(Math.abs(669 * (1 - 2 * SOLO_PAD) - 603), where).toBeLessThan(1.5);
        expect(sizes, where).toMatch(/, calc\(100vw - 4rem\)$/);
      }
    }
  });

  it("never writes a stray value into a class (Codex review: a prop named like a class string printed `true`)", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const doc = page(lang, design);
        const stray = [...doc.querySelectorAll("[class]")].filter((e) => e.getAttribute("class")!.split(/\s+/).some((t) => ["true", "false", "undefined", "null"].includes(t)));
        expect(stray.map((e) => `${e.tagName} ${e.getAttribute("class")}`), `${lang} ${design}`).toEqual([]);
      }
  });

  it("Horizon introduces the email app and describes the 43-to-3 example in the hero alt text", () => {
    for (const lang of LANGS) {
      const doc = page(lang, "letter");
      const hero = doc.querySelector(".horizon-hero")!;
      const subtitle = hero.querySelector("p")!.textContent!;
      expect(subtitle).toMatch(lang === "en"
        ? /email app for all your accounts.*puts what matters first.*drafts replies in your voice.*when to follow up/
        : /app de correo.*todas tus cuentas.*prioridad a lo importante.*respuestas con tu estilo.*hacer seguimiento/);
      expect(hero.querySelector<HTMLImageElement>("[data-recording=flow] img")?.alt).toMatch(/\b43\b.*(three|tres)/);
      expect([...hero.querySelectorAll("a")].map(a => a.hash)).toEqual(["#download", "#what-matters"]);
      expect(after(hero, doc.getElementById("download")!)).toBe(true);
    }
  });

  it("takes the hero at 3× too, sharp on a 4K screen at 300 % at the size the page shows it (plans 377 and 403)", () => {
    const m = shots as Record<string, { width: number; height: number; x3?: boolean }>;
    // the Inbox's own pictures stay in their bigger window (the Open Graph image comes from them)
    for (const mode of ["light", "dark"]) expect(m[`inbox-${mode}`], mode).toEqual(HERO_WINDOW);
    expect(HERO_WINDOW.width / HERO_WINDOW.height).toBeCloseTo(VIEWPORT.width / VIEWPORT.height, 5);
    for (const mode of ["light", "dark"]) expect(m[`${CALM_HERO}-${mode}`], mode).toEqual({ width: 1600, height: 1000, x3: true });
    for (const design of CALM_DESIGNS)
      for (const mode of ["light", "dark"]) {
        const where = `${design} ${mode}`;
        const name = design === "letter" ? "flow" : CALM_HERO;
        const width = design === "letter" ? 1440 : 1600;
        const img = page("en", design).querySelector(`[data-testid=hero-shot] img[data-mode=${mode}]`)!;
        const shown = Math.max(...[...img.getAttribute("sizes")!.matchAll(/(\d+)px\)?\s+(\d+)px/g)].map((x) => Number(x[2])));
        const version = design === "letter" ? "?v=3" : "";
        const files = ["", "@2x", "@3x"].map(suffix => `/shots/${name}-${mode}${suffix}.webp`);
        expect(img.getAttribute("srcset"), where).toBe(files.map((file, i) => `${file}${version} ${width * (i + 1)}w`).join(", "));
        if (design === "letter") {
          for (const file of files) expect(readFileSync(join(import.meta.dirname, "../public", file)).toString("ascii", 12, 16)).toBe("VP8L");
        }
        expect(img.getAttribute("data-full"), where).toBe(`/shots/${name}-${mode}@3x.webp${version}`);
        // its 3× file has at least 3 device pixels for each of the page's at the widest it's shown
        expect(width * 3 / shown, where).toBeGreaterThanOrEqual(3);
        expect(!!img.closest(".letter-window, .lumen-window"), where).toBe(design === "letter");
      }
    // a picture without a 3× file keeps 1× and 2× only
    const other = page("en", "letter").querySelector(`img[src="/shots/ai-promise-light.webp"]`)!;
    expect(other.getAttribute("srcset")).not.toContain("@3x");
  });

  it("shows the email app under the hero's words: its Inbox and What matters, first to load, and once (the owner, ninth round)", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const where = `${lang} ${design}`;
        const doc = page(lang, design);
        const name = design === "letter" ? "flow" : CALM_HERO;
        const shot = doc.querySelector("[data-testid=hero-shot]")!;
        expect(shot, where).not.toBeNull();
        const version = design === "letter" ? "?v=3" : "";
        const hero = `img[src="/shots/${name}-light.webp${version}"], img[src="/shots/${name}-dark.webp${version}"]`;
        const imgs = [...shot.querySelectorAll(hero)];
        expect(imgs.map((i) => i.getAttribute("data-mode")), where).toEqual(["light", "dark"]);
        for (const img of imgs) {
          expect(img.getAttribute("alt"), where).toBe(COPY[lang].alt[name]);
          expect(img.getAttribute("fetchpriority"), where).toBe("high");
        }
        const h1 = doc.querySelector("h1")!;
        const pro = doc.querySelector("[data-testid=hero-pro]")!;
        expect(after(h1, imgs[0]!), where).toBe(true);
        expect(after(pro, imgs[0]!), where).toBe(design === "lumen");
        expect(after(imgs[0]!, doc.getElementById("what-matters")!), where).toBe(true);
        expect(shot.textContent, where).not.toContain("Terno Pro");
        expect(doc.querySelectorAll(hero), where).toHaveLength(2);
      }
  });

  it("who can read your mail: syncing, Terno Pro and agents each in plain words, the privacy policy and the code (Business Source License), and the switch that keeps an account from the AI", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const c = COPY[lang].calm;
        const doc = page(lang, design);
        const where = `${lang} ${design}`;
        const privacy = lang === "es" ? "/es/privacy/" : "/privacy/";
        const trust = heading(doc, design === "letter" ? COPY[lang].horizon.privacy.title : c.trust.title, "h2")!.closest("section")!;
        if (design === "letter") {
          const { local, optional, choice } = COPY[lang].horizon.privacy;
          expect([...trust.querySelectorAll("li")].map(li => li.querySelector("p")?.textContent)).toEqual([local.body, optional.body, choice.body]);
        } else expect([...trust.querySelectorAll("[data-testid=trust-rows] li")].map((li) => li.textContent), where).toEqual((["sync", "pro", "agents"] as const).map((k) => `${c.trust.rows[k].label} ${c.trust.rows[k].text}`));
        expect([...trust.querySelectorAll("a")].map((a) => a.getAttribute("href")), where).toEqual([privacy, "https://github.com/luisiacc/terno"]);
        expect(c.trust.code, where).toContain("Business Source License");
        // the twelfth round: Pro's providers named, their terms that don't train on your mail; local AI tools only while
        // Terno is open (the app's own Allow agents line); the picture an account with its AI switched off
        // (Codex review: the no-training terms are Anthropic's, OpenAI's and TypeSafe AI's, said of them; "running", as closing the last
        // window leaves Terno running)
        expect(c.trust.rows.pro.text, where).toMatch(lang === "es" ? /Anthropic, OpenAI y TypeSafe AI no entrenan con él/ : /Anthropic, OpenAI and TypeSafe AI don’t train on it/);
        expect(c.trust.rows.agents.text, where).toMatch(lang === "es" ? /solo con Terno en marcha/ : /only while Terno is running/);
        expect(c.trust.rows.agents.label, where).toBe(lang === "es" ? "Herramientas de IA locales" : "Local AI tools");
        if (design === "lumen") expect([...trust.querySelectorAll(`img[src^="/shots/${CALM_TRUST.shot}-"]`)].map((i) => i.getAttribute("data-mode")), where).toEqual(["light", "dark"]);
        // no jargon: the owner's "Pro's relay" is gone from the page's words
        expect(trust.textContent, where).not.toMatch(/relay|relé/i);
        // agents link what they can reach, with no command to copy
        const agents = heading(doc, c.reasons.agents.title, "h2")!.closest("section")!;
        expect([...agents.querySelectorAll("a")].map((a) => a.getAttribute("href")), where).toEqual([`${privacy}#agents`]);
        expect(agents.querySelectorAll("pre, code, kbd"), where).toHaveLength(0);
        // "Measured, not promised." stays gone, with its numbers and its link
        expect(doc.body.textContent, where).not.toMatch(/Measured, not promised|Medido, no prometido|0[.,]7 ms|0[.,]5 s|How they’re measured|Cómo se miden/);
        expect(doc.querySelector('a[href*="PERFORMANCE.md"]'), where).toBeNull();
      }
    for (const lang of LANGS) {
      const privacy = new JSDOM(render(routes().find((r) => r.path === (lang === "es" ? "/es/privacy/" : "/privacy/"))!).body).window.document;
      for (const id of ["ai", "agents"]) expect(privacy.querySelector(`section#${id}`), `${lang} ${id}`).not.toBeNull();
    }
  });

  it("claims only what the app does (checked in the code, the eleventh round)", () => {
    const [en, es] = [COPY.en.calm, COPY.es.calm];
    // search reads the mail on the computer, every account and the archive, offline too (the owner, the twelfth round);
    // the archive offer needs more from that sender and is no AI
    expect(en.reasons.search.body).toBe("Search every account and your archive as you type. The mail Terno has synced is on your computer, so it’s fast, even offline.");
    expect(es.reasons.search.body).toContain("incluso sin conexión");
    expect(en.reasons.archive.body).toMatch(/when there are more from that sender.*A plain rule, not AI/);
    expect(es.reasons.archive.body).toMatch(/cuando hay más del mismo remitente.*Una regla, no IA/);
    // the AI never sends: a drafted reply waits for you (forwarding rules and an agent allowed to send are other things)
    expect(en.reasons.replies.body).toContain("Nothing is sent until you send it");
    // the twelfth round: the reply you ask for in a few words (⌘J in the composer, on whenever Pro is), not Reply ready
    // (off by default); its picture is that draft, written in the composer
    expect(en.reasons.replies.body).toMatch(/^Say what you mean in a few words, and Terno writes the reply/);
    expect(es.reasons.replies.body).toMatch(/^Di lo que quieres en pocas palabras y Terno escribe la respuesta/);
    expect(CALM_AI.find((r) => r.id === "replies")!.shots).toEqual(["ai-draft"]);
    expect(es.reasons.replies.body).toContain("No se envía nada hasta que lo envías tú");
    for (const lang of LANGS) expect(JSON.stringify(COPY[lang].calm), lang).not.toMatch(/never sends on its own|nunca envía por su cuenta/i);
    // agents are on at read only, on this computer: they change nothing unless you allow it, never "off until"
    expect(en.reasons.agents.body).toContain("change nothing unless you allow it");
    expect(es.reasons.agents.body).toContain("no cambian nada salvo que lo permitas");
    // Pro's server keeps none of what passes; nothing is promised of the provider
    expect(en.trust.rows.pro.text).toContain("Our server passes it on and keeps none of it");
    expect(es.trust.rows.pro.text).toContain("Nuestro servidor lo reenvía sin conservarlo");
    // an agent's permissions are Terno's, through its connector (the app and its provider decide the rest)
    expect(en.trust.rows.agents.text).toContain("through Terno");
    expect(es.trust.rows.agents.text).toContain("a través de Terno");
    // trying it: no phone app yet, the phone's mail app stays in step, and an account comes off any time
    // trying it, said once in the hero (the thirteenth round): beside your current app, the phone's mail in step
    expect(en.hero.tryIt).toMatch(/beside your current app; your phone’s mail stays in step/);
    expect(es.hero.tryIt).toMatch(/junto a tu app de siempre; el correo de tu móvil sigue al día/);
    // the providers the app has: Gmail, Outlook and IMAP, iCloud one of IMAP's presets; Mac and Linux said once, on the buttons
    expect(en.hero.tryIt).toContain("Gmail, Outlook, iCloud or IMAP");
    expect(es.hero.tryIt).toContain("Gmail, Outlook, iCloud o IMAP");
    // plan 359: the Mac's button opens a choice of Apple chip or Intel (Apple's own words, never "Apple silicon"), and
    // says macOS 13 (the bundled Electron's LSMinimumSystemVersion, Codex review)
    expect(COPY.en.download.macSub).toBe("Apple chip or Intel · macOS 13+");
    expect(COPY.es.download.macSub).toBe("Chip de Apple o Intel · macOS 13+");
    for (const lang of ["en", "es"] as const) {
      const d = COPY[lang].download;
      expect(JSON.stringify(d), lang).not.toMatch(/silicon/i);
      // how to tell: About This Mac's own labels (Chip on Apple's, Processor on Intel's)
      expect(d.which, lang).toContain(lang === "es" ? "Acerca de este Mac" : "About This Mac");
      expect(d.which, lang).toContain(lang === "es" ? "«Chip»" : "“Chip”");
      expect(d.which, lang).toContain(lang === "es" ? "«Procesador»" : "“Processor”");
    }
    // the licence named with what it lets you do (the organization-size limit is gone)
    expect(en.trust.code).toContain("free for personal and work email");
    expect(es.trust.code).toContain("gratis para correo personal y de trabajo");
    // “What matters” told whole: it lists what needs you, you open it, you mark it Done (the app's word); where it goes after isn't said (the owner, 2026-12-07)
    expect(en.problem.title).toBe("43 unread. Only 3 need you.");
    expect(es.problem.title).toBe("43 correos sin leer. Solo 3 necesitan tu atención.");
    expect(en.problem.body).toMatch(/lists what needs you.*open one.*mark it Done\.$/);
    expect(es.problem.body).toMatch(/muestra lo que te necesita.*ábrelo.*márcalo como Hecho\.$/);
    for (const lang of LANGS) expect(COPY[lang].meta.description, lang).not.toMatch(/the few|los pocos/);
  });

  it("asks in Claude, then ChatGPT, then Gemini (plan 378): a question answered from the showcase's mail through Terno at the app's Read only, Claude's shown without the script; one picture to assistive technology", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const where = `${lang} ${design}`;
        const a = COPY[lang].calm.agentsAsk;
        const doc = page(lang, design);
        // the drawing (its foot's words and buttons included) around the one picture
        const ask = doc.querySelector("[data-illustration=agents-ask]")!;
        const art = ask.querySelector("figure[role=img]")!;
        expect([art.tagName, art.getAttribute("role"), art.getAttribute("aria-label"), ask.getAttribute("data-ask")], where).toEqual(["FIGURE", "img", a.label, "0"]);
        // the old connector isn't on the home page any more (the blog keeps it, below)
        expect(doc.querySelector("[data-illustration=agents]"), where).toBeNull();
        // each app, its own mark: in the title bar, then the foot's buttons; a conversation for each, at the same place
        expect([...art.querySelectorAll(".ask-app")].map((e) => e.textContent), where).toEqual(ASK_APPS.map((app) => app.name));
        expect([...ask.querySelectorAll("[data-agent-mark]")].map((m) => m.getAttribute("data-agent-mark")), where).toEqual(["claude", "openai", "gemini", "claude", "openai", "gemini"]);
        expect(art.querySelectorAll(".ask-chat"), where).toHaveLength(ASK_APPS.length);
        // the foot's buttons, outside the picture: each named by its app, Claude's pressed, and disabled until the script
        // takes them up (so without it there's no button that does nothing)
        const picks = [...ask.querySelectorAll("button[data-ask-pick]")];
        expect(picks.map((b) => [b.getAttribute("aria-label"), b.getAttribute("aria-pressed"), b.hasAttribute("disabled"), art.contains(b)]), where).toEqual(
          ASK_APPS.map((app, i) => [app.name, String(i === 0), true, false]),
        );
        expect(picks[0]!.parentElement!.getAttribute("aria-label"), where).toBe(a.pick);
        // Gemini's gradient: an id of its own in each drawing, each mark filled from its own
        for (const mark of doc.querySelectorAll("[data-agent-mark=gemini]")) expect(mark.querySelector("path")!.getAttribute("fill"), where).toBe(`url(#${mark.querySelector("linearGradient")!.id})`);
        const ids = [...doc.querySelectorAll("[data-agent-mark=gemini] linearGradient")].map((g) => g.id);
        expect(new Set(ids).size, where).toBe(ids.length);
        for (const [i, app] of ASK_APPS.entries()) {
          const chat = a.chats[app.id];
          const shown = art.querySelector(`.ask-chat[data-ask-i="${i}"]`)!;
          expect(shown.textContent, `${where} ${app.id}`).toContain(chat.question);
          // each line, then the showcase's account it came from, in its own colour (Codex review: per line, not per answer)
          const lines = [...shown.querySelectorAll(".ask-answer > p")];
          expect(lines.map((l) => [l.querySelector("strong")!.textContent, l.querySelector(".ask-acct")!.textContent]), `${where} ${app.id}`).toEqual(chat.lines.map((l) => [l.who, l.from]));
          for (const [k, line] of chat.lines.entries()) {
            expect(lines[k]!.textContent, `${where} ${app.id}`).toBe(`${line.who} ${line.text}${line.from}`);
            expect(["Personal", "Northwind", "Studio", "Outlook"], `${where} ${line.from}`).toContain(line.from);
            expect(lines[k]!.querySelector(".ask-acct i[class*='bg-[#']"), `${where} ${line.from}`).not.toBeNull();
          }
          // and as text for assistive technology, still, outside the picture: the app, its question, each line and account
          const transcript = ask.querySelector("ul.sr-only")!;
          expect(art.contains(transcript), where).toBe(false);
          expect(transcript.children[i]!.textContent, `${where} ${app.id}`).toBe(`${app.name}: ${chat.question} ${chat.lines.map((l) => `${l.who} ${l.text} (${l.from})`).join(" ")}`);
          // Terno's search tool by its MCP name, at the app's own words for Read only
          expect(shown.textContent, `${where} ${app.id}`).toContain(`Terno · search_emails${COPY[lang].calm.agentsArt.read}`);
        }
        expect(art.querySelector('svg rect[fill="#3A86FF"]'), where).not.toBeNull();
        expect(ask.textContent, where).toContain(a.foot);
        // no inline style (the CSP refuses them)
        expect(ask.querySelectorAll("[style]"), where).toHaveLength(0);
      }
    // only what the connector is: on this computer, only while Terno runs, never "all your mail"
    for (const lang of LANGS) expect(COPY[lang].calm.agentsAsk.label, lang).not.toMatch(/all your mail|todo tu correo|spam|papelera|trash/i);
    // read only as the default, not a promise (Codex review): the user may allow more
    expect(COPY.en.calm.agentsAsk.label).toContain("read only unless you allow more");
    expect(COPY.es.calm.agentsAsk.label).toContain("solo leer salvo que le des más permisos");
    expect(COPY.en.calm.agentsAsk.foot).toBe("On this computer, only while Terno is running");
  });

  it("keeps the AI tools' connector on the blog, whose captions describe it: the tools with their own marks, Terno on this computer at the app's Read only, the accounts, only while Terno is running", () => {
    const doc = new JSDOM(render(routes().find((r) => r.path === blogPath("connect-claude-code-to-email-mcp"))!).body).window.document;
    const a = COPY.en.calm.agentsArt;
    const art = doc.querySelector("[data-illustration=agents]")!;
    expect([art.tagName, art.getAttribute("role"), art.getAttribute("aria-label")]).toEqual(["FIGURE", "img", a.label]);
    for (const name of ["Claude Code", "Codex", "Claude Desktop"]) expect(art.textContent, name).toContain(name);
    expect([...art.querySelectorAll("[data-agent-mark]")].map((m) => m.getAttribute("data-agent-mark"))).toEqual(["claude", "openai", "claude"]);
    for (const words of [a.computer, a.read, a.more, a.accounts, a.running]) expect(art.textContent, words).toContain(words);
    expect(art.querySelectorAll("[style]")).toHaveLength(0);
    // the app's own default level and its words (Codex review: from the app, so a rename or a new default fails here); the
    // site's "running" (not the app's "open")
    expect(DEFAULT_AGENTS).toEqual({ enabled: true, access: "read" });
    expect([COPY.en.calm.agentsArt.read, COPY.es.calm.agentsArt.read]).toEqual([APP_EN["settings.agents.access.read"], APP_ES["settings.agents.access.read"]]);
    expect(COPY.en.calm.agentsArt.running).toBe("Only while Terno is running");
    for (const lang of LANGS) expect(COPY[lang].calm.agentsArt.label, lang).not.toMatch(/all your mail|todo tu correo|spam|papelera|trash/i);
  });

  it("refreshes only the theme preview files requested by a targeted capture", () => {
    expect(previewFiles(["palette-github"])).toEqual(["palette-github-dark", "palette-github-light"]);
    expect(previewFiles(["palette-monokai"])).toEqual(["palette-monokai-dark"]);
    expect(previewFiles(["inbox"])).toEqual([]);
    expect(previewFiles()).toHaveLength(BUILTIN_THEMES.length);
  });

  it("counts the app's designs and palettes as the app has them", () => {
    const words: Record<number, [string, string]> = { 7: ["Seven", "Siete"], 26: ["twenty-six", "veintiséis"] };
    expect(COPY.en.calm.free.body.toLowerCase()).toContain(`${words[DESIGN_IDS.length]![0]} designs and ${words[BUILTIN_THEMES.length]![0]} color themes`.toLowerCase());
    expect(COPY.es.calm.free.body.toLowerCase()).toContain(`${words[DESIGN_IDS.length]![1]} diseños y ${words[BUILTIN_THEMES.length]![1]} temas de color`.toLowerCase());
    expect(COPY.en.pricing.free.points.looks.toLowerCase()).toContain(`${words[DESIGN_IDS.length]![0]} designs and ${words[BUILTIN_THEMES.length]![0]} color themes`.toLowerCase());
  });

  it("speaks calmly: no exclamation marks in its words, and no home page says “open source”, “Nothing slips”, the old agent command or a rival's name", () => {
    for (const lang of LANGS) expect(JSON.stringify(COPY[lang].calm), lang).not.toMatch(/[!¡]/);
    for (const lang of LANGS)
      for (const design of DESIGNS) {
        const text = new JSDOM(render(homeIn(lang, design)).body).window.document.body.textContent!;
        expect(text, `${lang} ${design}`).not.toMatch(/open source|código abierto|Nothing slips|claude mcp add|Bloop|Bytemail|GotEmail|\bTern\b|\bScape\b|Sunflower/i);
      }
  });
});

describe("plan 462: one Pro price for the whole site, the app's", () => {
  it("is core's built-in Pro, to the cent, and says the yearly price's month and saving from it", () => {
    expect([cents(PRO_PRICE.month), cents(PRO_PRICE.year), PRO_PRICE.currency]).toEqual([Math.round(PRO_MONTHLY.amount * 100), Math.round(PRO_YEARLY.amount * 100), PRO_MONTHLY.currency]);
    expect(PRO_YEARLY.currency).toBe(PRO_PRICE.currency);
    expect([YEARLY_MONTH, YEARLY_SAVING]).toEqual([Number(perMonth), 34]);
    expect([usd(11.99), usd(15), figure(94.99, "es"), figure(94.99, "en")]).toEqual(["US$11.99", "US$15", "94,99", "94.99"]);
    expect(PRO_PRICE_SHORT).toBe("US$11.99/month or US$94.99/year");
  });

  it("the Terms' Price point and Pro's line say it in either language", () => {
    const point = (lang: "en" | "es") => COPY[lang].pages.terms.sections.find((x) => x.id === "pro")!.points!.find((p) => p.startsWith(lang === "es" ? "**Precio.**" : "**Price.**"));
    expect(point("en")).toBe("**Price.** Pro is US$11.99 a month, or US$94.99 a year. The price, and any tax added for where you live, is shown at checkout before you pay.");
    expect(point("es")).toBe("**Precio.** Pro cuesta 11,99 US$ al mes, o 94,99 US$ al año. El precio, y cualquier impuesto que corresponda según dónde vivas, se muestra al pagar, antes de que pagues.");
    expect(COPY.en.pro.price).toBe("US$11.99 a month, or US$94.99 a year (US$7.92 a month).");
    expect(COPY.es.pro.price).toBe("US$11.99 al mes, o US$94.99 al año (US$7.92 al mes).");
  });

  it("no page, post or text file says the old price", () => {
    // a whole amount, or one with zero cents (US$15, US$15.00, US$15,00), then anything but more figures
    const old = /US\$ ?(15|144|12)(?:[.,]00)?(?![\d]|[.,]\d)|\b(15|144|12)(?:[.,]00)? US\$|Save 20%|Ahorra un 20%/;
    for (const said of ["US$15/month", "US$15, billed monthly", "US$144.", "US$15.00", "15 US$", "US$12/mo", "144 US$"]) expect(said).toMatch(old);
    for (const fine of ["US$11.99", "US$94,99", "US$7.92", "US$150", "US$1.20", "US$0", "US$12.50"]) expect(fine).not.toMatch(old);
    const all = routes();
    for (const route of all) {
      const page = render(route);
      expect(`${page.head}${page.body}`, route.path).not.toMatch(old);
    }
    const texts = staticTextFiles(all);
    for (const file of texts) expect(file.body, file.path).not.toMatch(old);
    // the blog and its feeds say the new one
    expect(texts.find((f) => f.path === "/llms-full.txt")!.body).toContain(PRO_PRICE_SHORT);
  });

  it("no copy writes Pro's price, its month or its saving itself: only pro-price.mjs does (Codex review: identical strings prove nothing)", () => {
    const src = join(__dirname);
    const files = (readdirSync(src, { recursive: true }) as string[]).filter((f) => /\.(ts|tsx|mjs)$/.test(f) && !/\.test\.|\.d\.mts$|^pro-price\.mjs$/.test(f));
    expect(files).toContain(join("copy", "en.ts"));
    // Free's US$0 and the Terms' US$50 cap are the only other amounts the site says
    const others = new Set(["US$0", "US$50", "50 US$"]);
    const figures = [PRO_PRICE.month, PRO_PRICE.year, YEARLY_MONTH].flatMap((x) => [figure(x, "en"), figure(x, "es")]);
    const found: string[] = [];
    for (const file of files)
      readFileSync(join(src, file), "utf8").split("\n").forEach((line, i) => {
        if (/^\s*(\/\/|\/?\*)/.test(line)) return;
        for (const m of line.matchAll(/US\$ ?\d[\d.,]*\d|US\$ ?\d|\d[\d.,]* US\$|Save \d+%|Ahorra un \d+%/g)) if (!others.has(m[0].replace(/[.,]$/, ""))) found.push(`${file}:${i + 1} ${m[0]}`);
        for (const f of figures) if (line.includes(f)) found.push(`${file}:${i + 1} ${f}`);
      });
    expect(found).toEqual([]);
  });
});

describe("the Privacy and Terms pages say what the app does (plan 341, Codex's review of the FAQ)", () => {
  const text = (path: string) => new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document.body.textContent!;
  it("plan 367: each policy's date is the one Windows' copy compares with (POLICY_DATES), in both languages", () => {
    for (const [lang, locale, words] of [["en", "en-US", "Last updated: "], ["es", "es-ES", "Última actualización: "]] as const)
      for (const page of ["terms", "privacy"] as const) {
        const day = new Intl.DateTimeFormat(locale, { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${POLICY_DATES[page]}T00:00:00Z`));
        expect(COPY[lang].pages[page].updated, `${lang} ${page}`).toBe(`${words}${day}`);
      }
  });

  it("the no-training line names every provider Pro's AI uses, TypeSafe AI too (plan 501: its data processing addendum, 2.7)", () => {
    expect(text("/privacy/")).toContain("Anthropic’s, OpenAI’s and TypeSafe AI’s say they don’t train their models on it");
    expect(text("/es/privacy/")).toContain("las de Anthropic, OpenAI y TypeSafe AI dicen que no entrenan sus modelos con ello");
  });

  it("plan 462: the Terms' Price point changed with Pro's price (plan 459, 2026-12-14), so the Terms are dated no earlier", () => {
    const price = (lang: "en" | "es") => COPY[lang].pages.terms.sections.flatMap((x) => [...x.body, ...(x.points ?? [])]).find((p) => /^\*\*(Price|Precio)\.\*\*/.test(p))!;
    expect(price("en")).toContain(`US$${PRO_MONTHLY.amount}`);
    expect(price("es")).toContain(`${String(PRO_MONTHLY.amount).replace(".", ",")} US$`);
    expect(POLICY_DATES.terms >= "2026-12-14").toBe(true);
  });

  it("name only the systems Terno runs on: Mac and Linux, never Windows (a waitlist, not an app)", () => {
    for (const path of ["/privacy/", "/es/privacy/", "/terms/", "/es/terms/"]) expect(text(path), path).not.toMatch(/Windows|%APPDATA%/);
    expect(COPY.en.pages.privacy.sections.flatMap((x) => x.body).join(" ")).toContain("on every system it runs on (Mac and Linux)");
    expect(COPY.es.pages.privacy.sections.flatMap((x) => x.body).join(" ")).toContain("en todos los sistemas donde funciona (Mac y Linux)");
  });
  it("say AI runs once it has a provider, Terno AI turning on when Pro starts (plans 211, 344: no \"off until you turn it on\")", () => {
    for (const path of ["/privacy/", "/es/privacy/", "/terms/", "/es/terms/", "/designs/midnight/"]) {
      const t = text(path);
      expect(t, path).not.toMatch(/off until you turn|until you turn (it|them) on|Nothing runs until you turn|desactivada hasta que la activas|desactivadas hasta que las activas|No funciona nada hasta que lo activas|desactivada hasta que eliges/i);
    }
    for (const [lang, path] of [["en", "/privacy/"], ["es", "/es/privacy/"], ["en", "/terms/"], ["es", "/es/terms/"]] as const) {
      const t = text(path);
      expect(t, path).toMatch(lang === "es" ? /Terno AI, que se activa de forma predeterminada cuando empieza Terno Pro|Se activa de forma predeterminada cuando empieza Terno Pro/ : /Terno AI, which turns on by default when Terno Pro starts|It turns on by default when Terno Pro starts/);
      // (Codex check: the app has no switch that turns Terno AI off in Settings → AI; an account is kept from it in Accounts)
      expect(t, path).not.toMatch(/turn (it|Terno AI) off (any time )?in Settings → AI|desactivarlo (cuando quieras )?en Ajustes → IA/);
    }
    // the per-account switch by the app's own name
    expect(text("/privacy/")).toContain(`“${APP_EN["account.ai"]}”`);
    expect(text("/es/privacy/")).toContain(`«${APP_ES["account.ai"]}»`);
  });
});

describe("the questions (plan 341, the owner's follow-up)", () => {
  it("render after pricing in both languages and both calm designs, each a native disclosure, its words the copy's, and the same words in FAQPage JSON-LD", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const where = `${lang} ${design}`;
        const { head, body } = render(homeIn(lang, design));
        const doc = new JSDOM(`<html><head>${head}</head><body>${body}</body></html>`).window.document;
        const faq = doc.getElementById("faq")!;
        const items = COPY[lang].faq.items;
        expect(items.length, where).toBeGreaterThanOrEqual(8);
        expect(items.length, where).toBeLessThanOrEqual(10);
        // after pricing, before the closing
        const closing = doc.getElementById("closing-title")!;
        expect([!!(doc.getElementById("pricing")!.compareDocumentPosition(faq) & 4), !!(faq.compareDocumentPosition(closing) & 4)], where).toEqual([true, true]);
        const details = [...faq.querySelectorAll("details")];
        expect(details.map((d) => d.querySelector("summary")?.textContent), where).toEqual(items.map((i) => i.q));
        expect(details.every((d) => !d.hasAttribute("open")), where).toBe(true);
        const answers = details.map((d) => d.querySelector("p")!.textContent);
        expect(answers, where).toEqual(items.map((i) => plainAnswer(i.a)));
        // the same words for search engines
        const ld = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!)).find((j) => j["@type"] === "FAQPage");
        expect(ld?.mainEntity.map((q: { name: string; acceptedAnswer: { text: string } }) => [q.name, q.acceptedAnswer.text]), where).toEqual(items.map((i) => [i.q, plainAnswer(i.a)]));
        expect(ld?.inLanguage, where).toBe(lang);
      }
    // Midnight, a preview with no questions, has no FAQPage
    const mn = render(homeIn("en", "midnight")).head;
    expect(mn, "midnight").not.toContain("FAQPage");
  });

  it("answers about Apple Intelligence with plan 336's measurements, never an adjective", () => {
    // Plan 336 (branch t3/benchmark-apple-intelligence, docs/plans/336-apple-intelligence-benchmark.md), macOS 26.6.2 on an
    // M2 Max, December 2026: summaries with a high-severity invented claim 50% (Claude judge) / 53% (GPT judge) → "about
    // half"; drafts with any invention 73% / 67% → "two in three"; categorize exact 31% / 26% → "about 3 times in 10";
    // "What matters": 100% didn't fit, its system prompt alone about 7,250 tokens against a 4,096-token window
    const en = COPY.en.faq.items.find((i) => i.id === "apple")!.a;
    const es = COPY.es.faq.items.find((i) => i.id === "apple")!.a;
    for (const fact of ["about half the summaries it wrote", "two in three of its drafts", "about 3 times in 10", "4,096-token window", "macOS 26, December 2026"]) expect(en, fact).toContain(fact);
    for (const fact of ["cerca de la mitad de los resúmenes que escribió", "dos de cada tres borradores", "unas 3 veces de cada 10", "4.096 tokens", "macOS 26, diciembre de 2026"]) expect(es, fact).toContain(fact);
    for (const a of [en, es]) expect(a, a).not.toMatch(/terrible|awful|bad\b|horrible|malísim|pésim/i);
  });
});

describe("no “calm” (the owner, 2026-12-07: another app uses the word; Terno owns “what matters”)", () => {
  it("no page, in either language, says calm, calma or tranquil in its title, descriptions, text or alt text", () => {
    for (const route of routes()) {
      const { head, body } = render(route);
      const d = new JSDOM(`<html><head>${head}</head><body>${body}</body></html>`).window.document;
      const seen = [d.title, ...[...d.querySelectorAll("meta[content]")].map((m) => m.getAttribute("content")), d.body.textContent, ...[...d.querySelectorAll("[alt], [aria-label], [title]")].flatMap((e) => [e.getAttribute("alt"), e.getAttribute("aria-label"), e.getAttribute("title")])].join(" ");
      expect(seen, route.path).not.toMatch(/\bcalm|\bcalma\b|tranquil|seren[oa]\b/i);
    }
    // the lead idea, said where it leads: the title, and the hero's line
    expect(COPY.en.meta.title).toBe("Terno: email down to what matters");
    expect(COPY.en.calm.hero.title).toBe("See what needs you. Then close it.");
    expect(COPY.en.calm.closing.title).toBe("Your mail, made to measure.");
  });
});

describe("every other page in Letter's style (plan 341)", () => {
  it("privacy, terms, the downloads, the waitlist and 404 render in Letter, always light, with Letter's header and footer", () => {
    const others = routes().filter((r) => r.page !== "home");
    expect(new Set(others.map((r) => r.page))).toEqual(new Set(["privacy", "terms", "download", "linux", "waitlist", "blog-index", "blog-post", "404"]));
    for (const route of others) {
      const { head, body, design, scheme } = render(route);
      expect([design, scheme], route.path).toEqual(["letter", "light"]);
      const doc = new JSDOM(`<html><head>${head}</head><body>${body}</body></html>`).window.document;
      // the owner: no dark variant on these pages (plan 341)
      expect(doc.querySelector('meta[name="color-scheme"]')?.getAttribute("content"), route.path).toBe("only light");
      expect([...doc.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")), route.path).toEqual(["#ffffff"]);
      const header = doc.querySelector("header.letter-bar")!;
      expect(header, route.path).not.toBeNull();
      const home = route.lang === "es" ? "/es/" : "/";
      const hrefs = [...header.querySelectorAll("a")].map((a) => a.getAttribute("href"));
      // the skip link sits in the header landmark; the header leads back to the home page's pricing and downloads
      expect(hrefs.slice(0, 2), route.path).toEqual(["#main", home]);
      expect(hrefs, route.path).toEqual(expect.arrayContaining([`${home}#pricing`, `${home}#faq`, `${home}#download`]));
      // no language link in the header (the owner, plan 341): the footer has the same page in the other language
      expect(header.querySelectorAll("[hreflang]"), route.path).toHaveLength(0);
      if (route.alternate) expect(doc.querySelector(`footer a[href="${route.alternate}"]`)?.getAttribute("lang"), route.path).toBe(route.lang === "es" ? "en" : "es");
    }
    // the live home page is light only too (the owner, plan 341), in both languages
    for (const path of ["/", "/es/"]) {
      const { head, scheme } = render(routes().find((r) => r.path === path)!);
      expect(scheme, path).toBe("light");
      expect(head, path).toContain('content="only light"');
    }
    // the previews keep their own: Midnight's always dark, the others the system's
    for (const design of DESIGNS) {
      const { head, scheme } = render(routes().find((r) => r.path === `/designs/${design}/`)!);
      expect(head.includes('content="light dark"'), design).toBe(design !== "midnight");
      expect(scheme, design).toBe(design === "midnight" ? "dark" : "system");
    }
  });

  it("a Spanish miss has its own 404, in Spanish, its way home to /es/ (Codex review)", () => {
    const es = routes().find((r) => r.path === "/es/404.html")!;
    expect(es, "route").toBeTruthy();
    expect([es.lang, es.noindex, es.file]).toEqual(["es", true, "es/404.html"]);
    const doc = new JSDOM(render(es).body).window.document;
    expect(doc.querySelector("h1")?.textContent).toBe(COPY.es.pages.notFound.title);
    expect(doc.querySelector(`main a[href="/es/"]`)?.textContent).toBe(COPY.es.pages.notFound.home);
    // inline links are underlined in the text's own color, so they stand out at rest (Codex review)
    const privacy = new JSDOM(render(routes().find((r) => r.path === "/privacy/")!).body).window.document;
    for (const a of privacy.querySelectorAll("main section a")) expect(a.className, a.textContent!).toContain("decoration-current");
  });

  it("the design-preview bar is only on the /designs/ previews, never on the live pages", () => {
    for (const route of routes()) {
      const bar = new JSDOM(render(route).body).window.document.querySelector(".site-preview-bar");
      expect(!!bar, route.path).toBe(route.path.startsWith("/designs/"));
    }
  });
});

describe("no organization-size limit (the owner, 2026-11-30; plan 341)", () => {
  it("the LICENSE's grant, LICENSING.md and the Terms in both languages let anyone use Terno free, at an organization of any size", () => {
    const read = (file: string) => readFileSync(join(import.meta.dirname, "../../..", file), "utf8");
    const limit = /Small Organi[sz]ations?|Organizaciones? Pequeñas?|100 employees|100 empleados|US\$5 million|US\$5,000,000|5 millones de US\$|Seat|larger organi[sz]ation|organización más grande|evaluate it for 30|evaluarla durante 30/i;
    const license = read("LICENSE");
    const grant = license.slice(license.indexOf("Additional Use Grant:"), license.indexOf("Change Date:"));
    // nothing anywhere in the licence still names the old limit, whatever its line breaks (Codex review)
    expect(license.replace(/\s+/g, " ")).not.toMatch(limit);
    expect(license.replace(/\s+/g, " ")).toContain("For information about alternative licensing arrangements for the Licensed Work, including permission to Sell, contact the Licensor");
    expect(grant).toMatch(/personal or business purposes,\s+including use by or on\s+behalf of an organization of any size/);
    expect(grant).toContain('This grant does not permit you to Sell the Licensed');
    expect(grant).not.toMatch(limit);
    // the rest of the licence as it was: the Change Date and the Change License
    expect(license).toMatch(/Change Date:\s+Three years after the date each version of the Licensed/);
    expect(license).toMatch(/Change License:\s+GNU Affero General Public License, version 3/);
    expect(read("LICENSING.md")).not.toMatch(limit);
    expect(read("LICENSING.md")).toContain("at an organization of any size");
    // the summaries keep the licence's own threshold for selling: "entirely or substantially" (Codex review)
    expect(license.replace(/\s+/g, " ")).toContain("whose value derives entirely or substantially from the functionality of the Licensed Work");
    expect(read("LICENSING.md")).toContain("whose value comes entirely or substantially from it");
    expect(COPY.en.pages.terms.sections.find((s) => s.id === "license")!.body[0]).toContain("whose value comes entirely or substantially from it");
    expect(COPY.es.pages.terms.sections.find((s) => s.id === "license")!.body[0]).toContain("cuyo valor provenga total o sustancialmente de ella");
    for (const lang of LANGS) {
      const terms = new JSDOM(render(routes().find((r) => r.path === (lang === "es" ? "/es/terms/" : "/terms/"))!).body).window.document.body.textContent!;
      expect(terms, lang).not.toMatch(limit);
      expect(terms, lang).toContain(lang === "es" ? "en una organización de cualquier tamaño" : "at an organization of any size");
    }
  });
});

describe("honest about what's free and what's Pro (the owner, plan 341)", () => {
  const live = routes().filter((r) => !r.path.startsWith("/designs/"));
  const doc = (route: Route) => {
    const { head, body } = render(route);
    return new JSDOM(`<html><head>${head}</head><body>${body}</body></html>`).window.document;
  };

  it("no page, in either language, says every feature is free (title, description, text, alt text)", () => {
    for (const route of [...live, ...routes().filter((r) => r.path.startsWith("/designs/"))]) {
      const d = doc(route);
      const all = [d.title, d.querySelector('meta[name="description"]')?.getAttribute("content") ?? "", d.body.textContent ?? "", ...[...d.querySelectorAll("img")].map((i) => i.getAttribute("alt") ?? "")].join(" ");
      // (the privacy policy's "Terno AI hace todas las funciones de IA" says what Terno AI runs, not what's free)
      expect(all, route.path).not.toMatch(/every feature|todas las funciones(?! de IA)/i);
    }
  });

  it("“no card” is said only of the free email app", () => {
    for (const lang of LANGS) {
      const c = COPY[lang];
      const said = (JSON.stringify(c).match(/[^"]*(no card|sin tarjeta)[^"]*/gi) ?? []).sort();
      // once, under Free's button (the thirteenth round: "no account" said less often)
      expect(said, lang).toEqual([c.pricing.free.terms]);
      expect((JSON.stringify({ calm: c.calm, pricing: c.pricing }).match(/no account|sin cuenta/gi) ?? []).length, lang).toBe(1);
    }
  });

  it("right under the hero, the AI is said to be Pro's with the way to pricing, and no price shows before pricing (the owner, the twelfth round)", () => {
    for (const lang of LANGS)
      for (const design of CALM_DESIGNS) {
        const d = new JSDOM(render(homeIn(lang, design)).body).window.document;
        const where = `${lang} ${design}`;
        const note = d.querySelector("[data-testid=hero-pro]")!;
        expect(note.textContent, where).toContain(COPY[lang].calm.hero.note);
        expect(COPY[lang].calm.hero.note, where).toMatch(lang === "es" ? /La app de correo es gratis; Terno Pro añade la IA/ : /The email app is free; Terno Pro adds the AI/);
        const pricing = d.getElementById("pricing")!;
        // The Ask transcript quotes Isabella’s invoice amount, unrelated to the price of Pro.
        const above = [...d.querySelectorAll("main *")].filter((e) => !e.matches("[data-recording=demo-ask] details p") && !e.children.length && !!(e.compareDocumentPosition(pricing) & 4)).map((e) => e.textContent).join(" ");
        expect(above, where).not.toMatch(/US\$|\$\d/);
        expect(note.querySelector('a[href="#pricing"]'), where).not.toBeNull();
        expect(!!(d.getElementById("download")!.compareDocumentPosition(note) & 4), where).toBe(true);
        expect(!!(note.compareDocumentPosition(d.getElementById("what-matters")!) & 4), where).toBe(true);
        // the AI says it's Terno Pro's, at “What matters” and under each AI part
        const wm = d.getElementById("what-matters")!;
        expect(wm.textContent, where).toContain(COPY[lang].calm.problem.ai);
        expect(wm.querySelectorAll("[data-testid=part-pro]"), where).toHaveLength(1);
        expect(d.querySelectorAll("main [data-testid=part-pro]"), where).toHaveLength(1 + CALM_AI.length);
      }
  });

  it("pricing says what's free and what's Pro without justifying the price, gives the yearly price's month, how Pro is bought and cancelled under its button, own keys one quiet line, and Free lists only what runs without AI", () => {
    for (const lang of LANGS)
      for (const design of DESIGNS) {
        const d = new JSDOM(render(homeIn(lang, design)).body).window.document;
        const where = `${lang} ${design}`;
        const pricing = d.getElementById("pricing")!;
        expect(pricing.textContent, where).toContain(`US$${PRO_MONTHLY.amount}`);
        const own = pricing.querySelectorAll("[data-testid=plan-own-key]");
        expect(own, where).toHaveLength(1);
        expect(!!(pricing.querySelector("[data-testid=plan-pro]")!.compareDocumentPosition(own[0]!) & 4), where).toBe(true);
        // never a Free point
        expect(pricing.querySelector("[data-testid=plan-free]")!.textContent, where).not.toContain(COPY[lang].pricing.ownKey);
        // the thirteenth round: Free's two lines under its button, as Pro's are under its own, so the cards line up
        const freeTerms = pricing.querySelector("[data-testid=plan-free] [data-testid=free-terms]")!;
        expect(freeTerms.textContent, where).toBe(`${COPY[lang].pricing.free.terms}${COPY[lang].pricing.free.use}`);
        expect(freeTerms.querySelectorAll("br"), where).toHaveLength(1);
        expect(pricing.querySelector("[data-testid=plan-pro] [data-testid=pro-terms] br"), where).not.toBeNull();
      }
    // Pro's card says what it adds, never that the free app is lesser, nor why it costs (the thirteenth round)
    expect(COPY.en.pricing.pro.blurb).toBe("Everything in Free, plus the AI behind “What matters”.");
    expect(COPY.es.pricing.pro.blurb).toBe("Todo lo de Gratis, más la IA de «Lo importante».");
    // own keys: a plain statement, no question, no pitch
    for (const lang of LANGS) expect(COPY[lang].pricing.ownKey, lang).not.toMatch(/[?¿]|Rather|Prefieres|no keys|sin claves/);
    // the title, in the owner's words (plan 341, tenth round): the app is free, the AI is Pro's
    expect(COPY.en.pricing.title).toBe("Free to use. Unlock AI with Terno Pro.");
    expect(COPY.es.pricing.title).toBe("Úsala gratis. Desbloquea la IA con Terno Pro.");
    // the owner (2026-12-07): no line justifying the price; Pro covers every account (checked in the code). What Pro's
    // AI is instead (the twelfth round): models each chosen for its work, "including" OpenAI's and Anthropic's best,
    // never "only" (categorizing runs on another provider's, core's ai-routing)
    for (const lang of LANGS) expect(COPY[lang].pricing.body, lang).not.toMatch(/costs real money|cuesta dinero|because|porque|\bonly\b|\bsolo\b/i);
    expect(COPY.en.pricing.body).toContain("a set of models, each chosen for the work it does best, including the best models from OpenAI and Anthropic");
    expect(COPY.es.pricing.body).toContain("un conjunto de modelos, cada uno elegido para lo que mejor hace, entre ellos los mejores de OpenAI y Anthropic");
    expect(COPY.en.pricing.body).toContain("One subscription covers all your accounts");
    expect(COPY.es.pricing.body).toContain("Una suscripción cubre todas tus cuentas");
    expect(COPY.en.pricing.free.per).toBe("the email app, without Terno AI");
    // US$94.99 a year is US$7.92 a month (to the cent), said beside it
    expect(perMonth).toBe("7.92");
    expect(COPY.en.pricing.pro.yearly).toBe(`or US$${PRO_YEARLY.amount} a year (US$${perMonth} a month)`);
    expect(COPY.es.pricing.pro.yearly).toBe(`o US$${PRO_YEARLY.amount} al año (US$${perMonth} al mes)`);
    // under Pro's button: bought in the app, cancelled any time; then the 14-day guarantee, linked to the terms' Refunds
    expect(COPY.en.pricing.pro.terms).toBe("Subscribe in the app · Cancel anytime");
    expect(COPY.en.pricing.pro.guarantee).toBe("[14-day money-back guarantee](/terms/#refunds)");
    // the Free card's agents point reads as a connection, not as AI; the lists match what the page shows (the looks,
    // the digest with “What matters”, snippets and shortcuts, promises and follow-ups)
    expect(COPY.en.pricing.free.points.agents).toBe("Connect your AI agents (MCP)");
    expect(COPY.en.pricing.free.points.looks).toBe("Seven designs and twenty-six color themes");
    expect(COPY.en.pricing.free.points.shortcuts).toBe("Snippets and keyboard shortcuts");
    expect(COPY.en.pricing.pro.points.whatMatters).toBe("“What matters”, with an optional newsletter digest");
    expect(COPY.en.pricing.pro.points.followups).toBe("Promises and follow-ups");
    expect(COPY.es.pricing.pro.points.followups).toBe("Promesas y seguimientos");
    for (const lang of LANGS) {
      // the Free card's own words never promise AI: an own key is pricing's one line, not a Free point
      const free = Object.values(COPY[lang].pricing.free.points).join(" ");
      expect(free, lang).not.toMatch(/\bkeys?\b|clave|local model|modelo local/i);
      expect(COPY[lang].pricing.free.blurb, lang).not.toMatch(/whole|toda la/i);
      // the price only in pricing (the owner, the twelfth round): not in the description either
      expect(COPY[lang].meta.description, lang).not.toMatch(/US\$/);
      // Codex's review: own keys don't promise the same results (a local model may do less), a shortcut to an AI view
      // isn't free, the agents themselves aren't Terno's, and the mailbox (not every byte of mail) stays on the computer
      expect(COPY[lang].pricing.ownKey, lang).not.toMatch(/same features|mismas funciones/i);
      expect(COPY[lang].pricing.ownKey, lang).toMatch(lang === "es" ? /dependen del modelo/ : /depend on the model/);
      expect(COPY[lang].pricing.free.points.shortcuts, lang).not.toMatch(/everything|todo/i);
      expect(COPY[lang].meta.description, lang).toMatch(lang === "es" ? /guarda tu buzón en tu ordenador/ : /keeps your mailbox on your computer/);
    }
  });
});

describe("the blog for SEO and AI agents (plan 361)", () => {
  const all = routes();
  const texts = staticTextFiles(all);
  const byPath = new Map(texts.map((t) => [t.path, t]));

  it("links Blog only from the footer on the main site and secondary pages, never in the top navigation bar", () => {
    for (const lang of LANGS) {
      for (const design of DESIGNS) {
        const doc = new JSDOM(render(homeIn(lang, design)).body).window.document;
        expect(doc.querySelector('header a[href="/blog/"]'), `${lang} ${design} header`).toBeNull();
        expect(doc.querySelector('footer a[href="/blog/"]'), `${lang} ${design} footer`).not.toBeNull();
      }
    }
    for (const route of all.filter((r) => r.page !== "home" && r.page !== "blog-post")) {
      const doc = new JSDOM(render(route).body).window.document;
      expect(doc.querySelector('header a[href="/blog/"]'), `${route.path} header`).toBeNull();
      expect(doc.querySelector('footer a[href="/blog/"]'), `${route.path} footer`).not.toBeNull();
    }
  });

  it("ships 101 English-only guides with unique slugs, valid JSON-LD, Markdown mirrors, clean callout bounds and zero banned phrases", () => {
    expect(BLOG_POSTS).toHaveLength(101);
    expect(new Set(BLOG_POSTS.map((p) => p.slug)).size).toBe(101);
    const shotDims = shots as Record<string, { width: number; height: number }>;
    const validPaths = new Set([...all.map((r) => r.path), ...texts.map((t) => t.path)]);
    const slugSet = new Set(BLOG_POSTS.map((p) => p.slug));

    const indexRoute = all.find((r) => r.page === "blog-index")!;
    const indexRendered = render(indexRoute);
    const indexDoc = new JSDOM(`<!doctype html><html lang="${indexRendered.lang}"><head>${indexRendered.head}</head><body>${indexRendered.body}</body></html>`).window.document;
    expect(indexRendered.scheme).toBe("light");
    expect(indexDoc.querySelector('link[rel="alternate"][type="text/plain"]')?.getAttribute("href")).toBe("https://terno.app/llms.txt");
    const indexLd = JSON.parse(indexDoc.querySelector('script[type="application/ld+json"]')!.textContent!) as { "@type": string; blogPost: unknown[] };
    expect(indexLd["@type"]).toBe("Blog");
    expect(indexLd.blogPost).toHaveLength(BLOG_POSTS.length);

    for (const post of BLOG_POSTS) {
      const route = all.find((r) => r.page === "blog-post" && r.slug === post.slug)!;
      expect(route.alternate).toBeNull();
      const rendered = render(route);
      expect(rendered.scheme).toBe("light");
      const doc = new JSDOM(`<!doctype html><html lang="${rendered.lang}"><head>${rendered.head}</head><body>${rendered.body}</body></html>`).window.document;
      expect(doc.querySelector('meta[property="og:type"]')?.getAttribute("content")).toBe("article");
      expect(doc.querySelector('link[rel="alternate"][type="text/markdown"]')?.getAttribute("href")).toBe(`https://terno.app${blogMarkdownPath(post.slug)}`);
      const lds = [...doc.querySelectorAll('script[type="application/ld+json"]')].map((s) => JSON.parse(s.textContent!) as { "@type": string });
      expect(lds.map((x) => x["@type"])).toContain("BlogPosting");
      expect(lds.map((x) => x["@type"])).toContain("BreadcrumbList");
      if (post.faq.length > 0) expect(lds.map((x) => x["@type"])).toContain("FAQPage");

      // Every related slug resolves to another real article
      for (const rel of post.related) {
        expect(slugSet.has(rel), `${post.slug} related -> ${rel}`).toBe(true);
        expect(rel, `${post.slug} self-related`).not.toBe(post.slug);
      }

      // Every internal link resolves to a real route or text feed
      for (const a of doc.querySelectorAll("main a[href^='/']")) {
        const href = a.getAttribute("href")!.split("#")[0]!;
        if (href.startsWith("/shots/")) continue;
        expect(validPaths.has(href), `${post.slug} -> ${href}`).toBe(true);
      }

      // Every screenshot (hero stage and body sections) exists in shots.json and every SVG callout fits inside its native dimensions
      const allShots = [
        ...(post.hero.type === "shot" ? [post.hero] : []),
        ...post.sections.flatMap((s) => s.blocks.filter((b) => b.type === "shot")),
      ];
      for (const shot of allShots) {
        const dims = shotDims[`${shot.name}-light`];
        expect(dims, `${post.slug} shot ${shot.name}`).toBeDefined();
        for (const c of shot.callouts ?? []) {
          expect(c.box.x).toBeGreaterThanOrEqual(0);
          expect(c.box.y).toBeGreaterThanOrEqual(0);
          expect(c.box.x + c.box.w).toBeLessThanOrEqual(dims!.width);
          expect(c.box.y + c.box.h).toBeLessThanOrEqual(dims!.height);
          expect(c.pin.x).toBeGreaterThanOrEqual(0);
          expect(c.pin.x).toBeLessThanOrEqual(dims!.width);
          expect(c.pin.y).toBeGreaterThanOrEqual(0);
          expect(c.pin.y).toBeLessThanOrEqual(dims!.height);
        }
      }

      // Banned copy, rival names, AI clichés, and prose em-dashes never appear in rendered posts or Markdown mirrors
      const bodyText = doc.body.textContent!;
      const articleText = doc.querySelector("article")!.textContent!;
      const md = byPath.get(blogMarkdownPath(post.slug))!.body;
      for (const text of [bodyText, md.replace(/!\[/g, "[")]) {
        expect(text, post.slug).not.toMatch(/open source|Nothing slips|claude mcp add|\bcalm\b|Superhuman|Mimestream|MailMate|Spark Mail|Thunderbird|Canary Mail|Glassmail|Apple Mail/i);
        expect(text, post.slug).not.toContain("!");
      }
      expect(articleText, `${post.slug} AI clichés`).not.toMatch(
        /\b(leverage|leveraging|unlock|unlocks|effortless|actionable|curated|tailored|high-signal|drowning in|first-class|under the hood|seamless|frictionless|streamline|empower|supercharge|holistic|paramount|delve|tapestry|game-changer|cutting-edge|revolutionize|intermediary)\b/i,
      );
      expect(articleText, `${post.slug} prose em-dash`).not.toContain("—");
      // a link inside **bold** isn't markup (parts/rich.tsx) and would show as raw Markdown
      expect(articleText, `${post.slug} raw link`).not.toMatch(/\]\((https?:|\/)/);
      expect(md).toContain(`# ${post.title}`);
    }
  });

  it("emits llms.txt, llms-full.txt, sitemap.xml with lastmod and robots.txt preserving /api/ disallow", () => {
    const llms = byPath.get("/llms.txt")!.body;
    const llmsFull = byPath.get("/llms-full.txt")!.body;
    const sitemap = byPath.get("/sitemap.xml")!.body;
    const robots = byPath.get("/robots.txt")!.body;

    expect(llms).toContain("https://terno.app/blog/");
    for (const post of BLOG_POSTS) {
      expect(llms).toContain(`https://terno.app${blogMarkdownPath(post.slug)}`);
      expect(llmsFull).toContain(`# ${post.title}`);
      expect(sitemap).toContain(`<loc>https://terno.app${blogPath(post.slug)}</loc><lastmod>${post.updatedAt}</lastmod>`);
    }
    expect(robots).toContain("User-agent: *");
    expect(robots).toContain("Disallow: /api/");
    expect(robots).toContain("Sitemap: https://terno.app/sitemap.xml");
  });

  it("distinguishes shortcut chords from alternatives in both HTML and Markdown (Codex review #7)", () => {
    const snippetsRoute = all.find((r) => r.page === "blog-post" && r.slug === "email-snippets-and-templates-guide")!;
    const doc = new JSDOM(render(snippetsRoute).body).window.document;
    const dts = [...doc.querySelectorAll(".letter-keys dt")].map((dt) => dt.textContent);
    expect(dts).toContain("J or K");
    expect(dts).toContain("⌘ + ;");
    expect(dts).toContain("⌘ + K");

    const md = byPath.get("/blog/email-snippets-and-templates-guide.md")!.body;
    expect(md).toContain("`J` or `K`");
    expect(md).toContain("`⌘ + ;`");
    expect(md).toContain("`⌘ + K`");
  });

  it("preserves newlines in multiline blog code blocks (Codex review #10)", () => {
    const codexRoute = all.find((r) => r.page === "blog-post" && r.slug === "connect-codex-to-email-mcp")!;
    const doc = new JSDOM(render(codexRoute).body).window.document;
    const toml = [...doc.querySelectorAll(".site-cmd code")].find((c) => c.textContent?.includes("[mcp_servers.terno]"));
    expect(toml).toBeDefined();
    expect(toml!.className).toContain("whitespace-pre-wrap");
    expect(toml!.textContent).toContain("\n");
  });
});
