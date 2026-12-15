/**
 * Plan 367: the site once Windows ships. `WINDOWS_STORE` is null in the code until the owner has the Store's product ID,
 * so this file renders the pages with one set (an ID of the right shape), as they will be the day
 * it's set: the Windows button, the words that name the systems, and the waitlist gone (the Worker's side is in
 * worker/windows-ships.test.ts).
 */
import { JSDOM } from "jsdom";
import { describe, expect, it, vi } from "vitest";
import { en, enWindows } from "./copy/en";
import { es, esWindows } from "./copy/es";
import { POLICY_DATES, withWindows } from "./copy/windows";

vi.mock("./windows", async (original) => ({ ...(await original<typeof import("./windows")>()), WINDOWS_STORE: { productId: "9NTERNOTEST1", since: "2026-12-20" } }));

const { COPY } = await import("./copy");
const { render, routes, staticTextFiles } = await import("./entry-server");
const { DESIGNS } = await import("./site");
const { WINDOWS_STORE, isStoreId, storeInstallerUrl } = await import("./windows");

const LANGS = ["en", "es"] as const;
const home = (lang: (typeof LANGS)[number], design: (typeof DESIGNS)[number]) => new JSDOM(render({ ...routes().find((r) => r.path === (lang === "es" ? "/es/" : "/"))!, design }).body).window.document;
const page = (path: string) => new JSDOM(render(routes().find((r) => r.path === path)!).body).window.document;

describe("plan 367: once Windows ships", () => {
  it("the test's ID is one the Store would give, and the button leads to the Store's web installer", () => {
    expect(isStoreId(WINDOWS_STORE!.productId)).toBe(true);
    expect(storeInstallerUrl(WINDOWS_STORE!)).toBe("https://get.microsoft.com/installer/download/9NTERNOTEST1");
  });

  it("every home design, in each language: one main button per computer (the Mac's as rendered) and an \"Other systems\" menu with the rest", () => {
    for (const lang of LANGS)
      for (const design of DESIGNS) {
        const doc = home(lang, design);
        const where = `${lang} ${design}`;
        const copy = COPY[lang];
        const d = copy.download;
        const windows = lang === "es" ? "/download/windows?lang=es" : "/download/windows";
        const linux = lang === "es" ? "/es/download/linux/" : "/download/linux/";
        const rows = [...doc.querySelectorAll("[data-platforms]")];
        // the hero's and the closing's (the owner, 2026-12-11)
        expect(rows.length, where).toBe(2);
        for (const row of rows) {
          // the main buttons, the Mac's first and the only one shown until client.ts knows the visitor's computer
          const mains = [...row.children].filter((e) => e.hasAttribute("data-os"));
          expect(mains.map((e) => [e.getAttribute("data-os"), e.hasAttribute("hidden")]), where).toEqual([["mac", false], ["windows", true], ["linux", true]]);
          const button = row.querySelector<HTMLAnchorElement>('[data-testid="download-windows"]')!;
          expect([button.getAttribute("href"), button.textContent, button.querySelector("svg") !== null], where).toEqual([windows, `${d.windows}${d.windowsSub}`, true]);
          // every main button looks the same: the design's main class, the Mac's on its menu's button
          const mac = row.querySelector('[data-testid="mac-menu"] > summary')!;
          expect([button.className, row.querySelector('[data-testid="download-linux"]')!.className], where).toEqual([mac.className, mac.className]);
          // the menu: its button names what it holds; its entries are every computer's, the Mac's hidden as rendered
          const menu = row.querySelector('[data-testid="other-menu"]')!;
          expect(menu.querySelector("summary")!.className, where).not.toBe(mac.className);
          const names = [...menu.querySelectorAll(".site-other-names > span")].map((e) => [e.textContent, e.hasAttribute("hidden")]);
          expect(names, where).toEqual([[d.macName, true], [d.windowsName, false], [d.linuxName, false]]);
          expect(menu.querySelector("summary")!.textContent, where).toBe(`${d.others}${d.macName}${d.windowsName}${d.linuxName}`);
          const entries = [...menu.querySelectorAll(".site-mac-panel a")].map((a) => [a.getAttribute("data-testid"), a.getAttribute("href"), a.hasAttribute("hidden"), a.hasAttribute("data-other")]);
          expect(entries, where).toEqual([
            ["other-mac-apple", lang === "es" ? "/download/mac?lang=es" : "/download/mac", true, true],
            ["other-mac-intel", lang === "es" ? "/download/mac-intel?lang=es" : "/download/mac-intel", true, true],
            ["other-windows", windows, false, true],
            ["other-linux", linux, false, true],
          ]);
          // how to tell your Mac goes with the Mac's entries (Codex review)
          const hint = menu.querySelector(".site-mac-panel .site-mac-hint")!;
          expect([hint.textContent, hint.getAttribute("data-os"), hint.hasAttribute("data-other"), hint.hasAttribute("hidden")], where).toEqual([d.which, "mac", true, true]);
        }
      }
  });

  it("closes the waitlist everywhere: no form, section, link, page or word of it; the hero note keeps pricing", () => {
    for (const lang of LANGS)
      for (const design of DESIGNS) {
        const doc = home(lang, design);
        const where = `${lang} ${design}`;
        expect(doc.querySelector("form, #waitlist, a[href*='waitlist']"), where).toBeNull();
        expect(doc.body.textContent, where).not.toMatch(/waitlist|lista de espera/i);
      }
    for (const lang of LANGS) {
      const pro = home(lang, "letter").querySelector("[data-testid=hero-pro]")!;
      expect([...pro.querySelectorAll("a")].map((a) => a.getAttribute("href")), lang).toEqual(["#pricing"]);
      expect(pro.textContent, lang).toBe(`${COPY[lang].calm.hero.note} ${COPY[lang].pro.seePricing}`);
    }
    expect(routes().filter((r) => r.page === "waitlist")).toEqual([]);
  });

  it("pricing: Windows' link waits for Windows (client.ts); the line under each button names the other two and leads to the downloads", () => {
    for (const lang of LANGS)
      for (const design of DESIGNS) {
        const p = COPY[lang].pricing.pro;
        const where = `${lang} ${design}`;
        for (const plan of home(lang, design).querySelectorAll("[data-testid=plan-free], [data-testid=plan-pro]")) {
          const windows = plan.querySelector("a[data-get=windows]")!;
          expect([windows.getAttribute("href"), windows.hasAttribute("hidden")], where).toEqual([lang === "es" ? "/download/windows?lang=es" : "/download/windows", true]);
          const other = plan.querySelector("a[data-get=other]")!;
          expect([other.getAttribute("href"), other.hasAttribute("data-others"), other.textContent, other.getAttribute("data-windows-label"), other.getAttribute("data-linux-label")], where).toEqual(["#download", true, p.alsoOthers.mac, p.alsoOthers.windows, p.alsoOthers.linux]);
        }
      }
  });

  it("names Windows wherever the site names the systems, in both languages", () => {
    expect(COPY.en.meta.description).toContain("an email app for Mac, Windows and Linux");
    expect(COPY.es.meta.description).toContain("una app de correo para Mac, Windows y Linux");
    expect(COPY.en.hero.note).toBe("The email app is free · Mac (Apple chip or Intel), Windows and Linux");
    expect(COPY.es.calm.phone.lead).toContain("Terno es para Mac, Windows y Linux.");
    expect(COPY.en.pricing.free.note).toBe("for Mac, Windows and Linux");
    const faq = (lang: (typeof LANGS)[number]) => COPY[lang].faq.items.find((i) => i.id === "platforms")!.a;
    expect(faq("en")).toBe("Terno runs on Macs with an Apple chip or an Intel processor (macOS 13 or later), on Windows 10 and later (from the Microsoft Store) and on Linux. There’s no phone app; your phone’s mail app keeps working with the same accounts.");
    expect(faq("es")).not.toMatch(/lista de espera/);
    // the structured data, the AI agents' map and every blog post's closing line
    const head = render(routes().find((r) => r.path === "/")!).head;
    expect(head).toContain('"operatingSystem":"macOS, Windows, Linux"');
    const llms = staticTextFiles(routes()).find((f) => f.path === "/llms.txt")!.body;
    expect(llms).toContain("Windows 10+ (from the Microsoft Store)");
    expect(llms).not.toContain("waitlist");
    const blog = routes().find((r) => r.path === "/blog/")!;
    expect(render(blog).body).toContain("free for Mac, Windows, and Linux, with no account");
    const post = render(routes().find((r) => r.page === "blog-post")!).body;
    expect(post).toContain("any IMAP account on Mac, Windows, or Linux.");
    expect(post).toContain("Download for Mac, Windows, or Linux");
  });

  it("both languages change the same places (Codex review: a missing Spanish line would keep an old claim)", () => {
    const places = (w: ReturnType<typeof enWindows>) => [Object.keys(w.set).sort(), w.swaps.map(([path]) => path)];
    for (const since of ["2026-12-20", "2026-12-01"]) expect(places(esWindows(new Date(`${since}T00:00:00Z`))), since).toEqual(places(enWindows(new Date(`${since}T00:00:00Z`))));
  });

  it("a policy keeps its own date when it changed after Windows shipped (Codex review)", () => {
    const early = new Date("2026-12-01T00:00:00Z");
    for (const [base, windows] of [[en, enWindows], [es, esWindows]] as const) {
      const copy = withWindows(base, windows(early));
      expect([copy.pages.terms.updated, copy.pages.privacy.updated], base.lang).toEqual([base.pages.terms.updated, base.pages.privacy.updated]);
    }
    // between the two: only the older moves (plan 462: the Terms, December 14, are newer than the Privacy policy)
    const older = POLICY_DATES.terms < POLICY_DATES.privacy ? "terms" : "privacy";
    const newer = older === "terms" ? "privacy" : "terms";
    expect(POLICY_DATES[older] < POLICY_DATES[newer]).toBe(true);
    const mid = withWindows(en, enWindows(new Date(`${POLICY_DATES[newer]}T00:00:00Z`)));
    const day = new Intl.DateTimeFormat("en-US", { dateStyle: "long", timeZone: "UTC" }).format(new Date(`${POLICY_DATES[newer]}T00:00:00Z`));
    expect([mid.pages[older].updated, mid.pages[newer].updated]).toEqual([`Last updated: ${day}`, en.pages[newer].updated]);
    // the Microsoft Store's first day (December 11) leaves the Terms' own date
    expect(withWindows(en, enWindows(new Date("2026-12-11T00:00:00Z"))).pages.terms.updated).toBe("Last updated: December 14, 2026");
  });

  it("a swap must find its sentence in its own field, once", () => {
    const moved = structuredClone(en);
    moved.calm.phone.lead = "Terno runs on your computer.";
    moved.calm.closing.body = `${moved.calm.closing.body} Terno is for Mac and Linux.`;
    expect(() => withWindows(moved, enWindows(new Date("2026-12-20T00:00:00Z")))).toThrow(/calm\.phone\.lead has “Terno is for Mac and Linux\.” 0 times/);
  });

  it("the policies say what Windows does (plans 365, 366), that the waitlist closed, and when they changed", () => {
    const text = (path: string) => page(path).body.textContent!;
    expect(text("/privacy/")).toContain("on every system it runs on (Mac, Windows and Linux)");
    expect(text("/privacy/")).toContain("by Windows’ data protection for your account on Windows");
    // the folder the Store copy picks on Windows (plan 368), never a promise about uninstalling (Codex review: the
    // installer keeps the profile); the Store's updates; the limiter and Microsoft's site said
    expect(text("/privacy/")).toContain("`%USERPROFILE%\\.terno` on Windows, `~/.config/Terno` on Linux".replaceAll("`", ""));
    expect(text("/privacy/")).not.toMatch(/uninstall/i);
    expect(text("/privacy/")).toContain("On Windows, the Microsoft Store updates Terno, as it does its other apps.");
    expect(text("/privacy/")).toContain("Your IP address is used for a moment to stop abuse and is not stored. The Windows download button takes you to the Microsoft Store’s installer, on Microsoft’s site and under Microsoft’s own privacy terms.");
    expect(text("/es/privacy/")).toContain("%USERPROFILE%\\.terno en Windows");
    expect(text("/es/privacy/")).toContain("En Windows, Microsoft Store actualiza Terno");
    expect(text("/privacy/")).not.toContain("On a Mac and on Linux, Terno includes");
    expect(text("/privacy/")).toContain("Until December 2026 the site also had a waitlist");
    expect(text("/privacy/")).toContain("to tell that person Terno is ready for the platform they chose");
    expect(text("/es/privacy/")).toContain("en todos los sistemas donde funciona (Mac, Windows y Linux)");
    expect(text("/es/privacy/")).toContain("Hasta diciembre de 2026 el sitio tuvo también una lista de espera");
    for (const path of ["/privacy/", "/terms/"]) expect(text(path), path).toContain("Last updated: December 20, 2026");
    for (const path of ["/es/privacy/", "/es/terms/"]) expect(text(path), path).toContain("Última actualización: 20 de diciembre de 2026");
    for (const path of ["/terms/", "/es/terms/"]) expect(text(path), path).not.toMatch(/waitlist|lista de espera/i);
  });
});
