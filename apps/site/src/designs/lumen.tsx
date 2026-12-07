import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_AI, CALM_DESIGNS, CALM_FREE, CALM_HERO, CALM_WM, privacyPath } from "../parts/calm";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, WaitlistLink } from "../parts/download";
import { ChevronRight, Github } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { ProWideShot } from "../parts/pro";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

/**
 * Lumen (plan 97, design 1), the calm page (plan 341): the app's own default design as a website. Warm paper, Figtree,
 * the brand blue used sparingly, centered titles with room around them. Picture, short text, picture (the owner, plan
 * 341's ninth round): the app under the hero; the pain, then “What matters” in a large window and its parts; the email
 * app's own, each a sentence or two beside a real picture; the price; the downloads.
 */

const wrap = "mx-auto w-full max-w-6xl px-6 sm:px-8";
const h2 = "text-[2rem] leading-[1.1] font-semibold tracking-[-0.025em] text-balance sm:text-[2.6rem]";
const h3 = "text-[1.35rem] leading-[1.2] font-semibold tracking-[-0.02em] text-balance sm:text-[1.6rem]";
const lead = "text-lg leading-relaxed text-(--l-muted) text-pretty";
const card = "lumen-card overflow-hidden rounded-2xl";
/** a soft tinted stage that a picture sits on, like a product photo */
const stage = "lumen-stage rounded-3xl p-3 sm:p-10";
/** a section's space: generous, the same everywhere */
const section = "py-28 sm:py-40";

/**
 * A part: its words on one side, its picture on the other; `flip` puts the picture first on wide screens. A part of
 * “What matters” is a block under its section (an h3); one of the email app's own is a section of its own (`id`: an h2,
 * set as the parts' titles are), with its links under its words.
 */
function Row({ f, id, flip, links, children }: { f: { title: string; body: string }; id?: string; flip?: boolean; links?: ReactNode; children: ReactNode }) {
  const Title = id ? "h2" : "h3";
  const Box = id ? "section" : "div";
  return (
    <Box {...(id && { "aria-labelledby": `${id}-title` })} className="mt-20 grid items-center gap-10 sm:mt-28 lg:grid-cols-12 lg:gap-16">
      <div className={`lg:col-span-5 ${flip ? "lg:order-2 lg:col-start-8" : ""}`}>
        <Title {...(id && { id: `${id}-title` })} className={h3}>
          {f.title}
        </Title>
        <p className={`mt-4 ${lead}`}>{f.body}</p>
        {links && <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[0.98rem]">{links}</p>}
      </div>
      <div className={`lg:col-span-7 ${flip ? "lg:order-1 lg:col-start-1" : ""}`}>{children}</div>
    </Box>
  );
}

/** A part's words, centered under or over its picture; `id` as Row's. */
function Words({ f, id, className = "" }: { f: { title: string; body: string }; id?: string; className?: string }) {
  const Title = id ? "h2" : "h3";
  return (
    <div className={`mx-auto max-w-2xl text-center ${className}`}>
      <Title {...(id && { id: `${id}-title` })} className={h3}>
        {f.title}
      </Title>
      <p className={`mt-4 ${lead}`}>{f.body}</p>
    </div>
  );
}

/** One part of the app, from its own section picture (`<part>-detail`), shown whole. */
function Section({ name, copy, wide = "" }: { name: ShotName; copy: SiteCopy; wide?: string }) {
  return (
    <div className={`relative ${wide}`}>
      <Shot name={name} copy={copy} sizes={`(min-width: 1024px) 620px, ${wide ? "(min-width: 640px) 92vw, 470px" : "92vw"}`} className="block h-auto w-full" />
    </div>
  );
}

function Downloads({ copy }: { copy: SiteCopy }) {
  return (
    <>
      <DownloadMac copy={copy} className="lumen-btn h-14 gap-3 rounded-2xl pr-6 pl-5 text-[1.05rem]" subClassName="text-[0.78rem] font-normal" />
      <DownloadLinux copy={copy} className="lumen-btn-quiet h-14 gap-3 rounded-2xl pr-6 pl-5 text-[1.05rem]" subClassName="text-[0.78rem] font-normal text-(--l-muted)" />
    </>
  );
}

export const Lumen: HomeDesign = ({ copy }) => {
  const c = copy.calm;
  const otherLang = copy.lang === "es" ? "en" : "es";
  const [promises, followups, people] = CALM_AI;
  const [archive, search, design, local, agents] = CALM_FREE;
  return (
    <div className="lumen min-h-dvh font-figtree text-(--l-fg)">
      <header className={`${wrap} flex h-20 items-center justify-between gap-6`}>
        <a href="#main" className="site-skip">
          {copy.skip}
        </a>
        <a href={copy.lang === "es" ? "/es/" : "/"} aria-label={copy.nav.home} className="flex items-center gap-2.5 text-[1.05rem] font-semibold tracking-tight">
          <Logo size={28} />
          <span aria-hidden="true">Terno</span>
        </a>
        <nav className="flex items-center gap-1 text-[0.95rem]">
          <a href="#pricing" className="lumen-navlink max-sm:hidden">
            {copy.nav.pricing}
          </a>
          <a href={copy.nav.languageHref} hrefLang={otherLang} lang={otherLang} className="lumen-navlink">
            {copy.nav.language}
          </a>
          <a href={`#${DOWNLOAD_ANCHOR}`} className="lumen-btn ml-2 h-9 rounded-full px-4 text-[0.9rem]">
            {copy.nav.download}
          </a>
        </nav>
      </header>

      <main id="main">
        <section className="pt-20 sm:pt-32" aria-labelledby="hero-title">
          <div className={`${wrap} flex flex-col items-center text-center`}>
            <h1 id="hero-title" className="max-w-4xl text-[2.9rem] leading-[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-[5rem]">
              {c.hero.title}
            </h1>
            <p className="mt-7 max-w-2xl text-lg leading-relaxed text-(--l-muted) text-balance sm:text-xl">{c.hero.subtitle}</p>
            <div id={DOWNLOAD_ANCHOR} className="mt-10 flex scroll-mt-24 flex-col items-center gap-4 sm:flex-row">
              <Downloads copy={copy} />
            </div>
            {/* the owner (plan 341, honesty): what's free and what's Pro, right under the promise */}
            <p className="mt-7 max-w-xl text-[0.98rem] leading-relaxed text-balance text-(--l-muted)" data-testid="hero-pro">
              {c.hero.note}{" "}
              <a href="#pricing" className="lumen-link whitespace-nowrap">
                {copy.pro.seePricing}
              </a>
            </p>
            <p className="mt-2 text-sm text-(--l-muted)">
              <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className="lumen-quietlink underline decoration-(--l-muted) underline-offset-4" />
            </p>
          </div>
          {/* the owner (plan 341): the email app itself first, its Inbox with a conversation open (free: no Pro note) */}
          <div className="mx-auto mt-16 w-full max-w-[68rem] px-4 sm:mt-20 sm:px-8" data-testid="hero-shot">
            <Window className="lumen-window lumen-window-hero site-app-window rounded-[14px] sm:rounded-2xl">
              <div className="site-app-shot">
                <Shot name={CALM_HERO} copy={copy} eager sizes="(min-width: 1088px) 1024px, (min-width: 640px) 92vw, 400vw" />
              </div>
            </Window>
          </div>
        </section>

        {/* the pain, “What matters” answering it in a large window, then its parts: one line says they run on AI, with Pro */}
        <section id={WM_ANCHOR} aria-labelledby="wm-title" className="lumen-hero scroll-mt-6 overflow-hidden pt-28 pb-8 sm:pt-40">
          <div className={`${wrap} text-center`}>
            <h2 id="wm-title" className={`mx-auto max-w-3xl ${h2}`}>
              {c.problem.title}
            </h2>
            <p className={`mx-auto mt-5 max-w-2xl ${lead}`}>{c.problem.body}</p>
            <p className="mx-auto mt-4 max-w-2xl text-sm leading-relaxed text-pretty text-(--l-muted)">
              {c.problem.ai}{" "}
              <a href={`${privacyPath(copy)}#ai`} className="lumen-link inline-flex items-center gap-0.5 whitespace-nowrap">
                {c.problem.aiLink}
                <ChevronRight size="1.15em" />
              </a>
            </p>
          </div>
          <div className="mx-auto mt-14 w-full max-w-[68rem] px-4 sm:mt-16 sm:px-8">
            <Window className="lumen-window lumen-window-hero site-wm-window rounded-[14px] sm:rounded-2xl">
              <div className="site-wm-shot">
                <Shot name={CALM_WM.shot} copy={copy} sizes="(min-width: 1088px) 1024px, (min-width: 640px) 92vw, 200vw" />
              </div>
            </Window>
          </div>
          <div className={wrap}>
            <Row f={c.reasons[promises.id]}>
              <div className={stage}>
                <div className={card}>
                  <Section name={promises.shot} copy={copy} wide="site-wide site-snug" />
                </div>
              </div>
            </Row>
            <Row f={c.reasons[followups.id]} flip>
              <div className={stage}>
                <div className={card}>
                  <Section name={followups.shot} copy={copy} wide="site-wide" />
                </div>
              </div>
            </Row>
            {/* its words over it, as every part's come before its picture */}
            <div className="mx-auto mt-20 max-w-5xl sm:mt-28">
              <Words f={c.reasons[people.id]} />
              <Window className="lumen-window site-pro-lead-window mt-12 rounded-xl">
                <ProWideShot name={people.shot} copy={copy} sizes="(min-width: 1024px) 1024px, (min-width: 640px) 92vw, 200vw" />
              </Window>
            </div>
          </div>
        </section>

        {/* the email app's own (no AI): each a section, a sentence or two beside its picture */}
        <div className={`lumen-band ${section} sm:pt-32`}>
          <div className={`${wrap} [&>*:first-child]:mt-0`}>
            <Row id={archive.id} f={c.reasons[archive.id]}>
              <div className={stage}>
                <div className={card}>
                  {/* whole on a phone too: its right end says the offer covers new mail */}
                  <Section name={archive.shot} copy={copy} />
                </div>
              </div>
            </Row>
            <Row id={search.id} f={c.reasons[search.id]} flip>
              <div className={stage}>
                <div className={`${card} mx-auto max-w-[400px]`}>
                  <Section name={search.shot} copy={copy} />
                </div>
              </div>
            </Row>
            <section aria-labelledby={`${design.id}-title`}>
              <Words id={design.id} f={c.reasons[design.id]} className="mt-24 sm:mt-32" />
              {/* the app's designs: three by two on wide screens, two by three on a phone */}
              <ul className="mt-12 grid grid-cols-2 gap-x-4 gap-y-6 md:grid-cols-3 md:gap-6">
                {CALM_DESIGNS.map(([id, name]) => (
                  <li key={name}>
                    <figure>
                      <Window className="lumen-window rounded-xl">
                        <Shot name={name} copy={copy} sizes="(min-width: 1024px) 350px, (min-width: 768px) 30vw, 45vw" />
                      </Window>
                      <figcaption className="mt-3 text-center text-sm font-medium text-(--l-muted)">{copy.designs[id]}</figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            </section>
            <Row
              id={local.id}
              f={c.reasons[local.id]}
              links={
                <>
                  <a href={privacyPath(copy)} className="lumen-link">
                    {c.links.privacy}
                  </a>
                  <a href={GITHUB} className="lumen-link inline-flex items-center gap-1.5">
                    <Github size="1.15em" />
                    {c.links.code}
                  </a>
                </>
              }
            >
              <div className={stage}>
                <div className={card}>
                  {/* on a phone, legible: its words at the left, the bar running on past the frame */}
                  <Section name={local.shot} copy={copy} wide="site-wide site-tools-none" />
                </div>
              </div>
            </Row>
            <Row
              id={agents.id}
              f={c.reasons[agents.id]}
              flip
              links={
                <a href={`${privacyPath(copy)}#agents`} className="lumen-link">
                  {c.links.agents}
                </a>
              }
            >
              <div className={stage}>
                <div className={card}>
                  <Section name={agents.shot} copy={copy} wide="site-tools-none" />
                </div>
              </div>
            </Row>
          </div>
        </div>

        <section id="pricing" aria-labelledby="pricing-title" className={`lumen-band scroll-mt-6 ${section}`}>
          <div className={wrap}>
            <div className="mx-auto max-w-2xl text-center">
              <h2 id="pricing-title" className={h2}>
                {copy.pricing.title}
              </h2>
              <p className={`mx-auto mt-5 max-w-xl ${lead}`}>{copy.pricing.body}</p>
            </div>
            <div className="lumen-plans mt-14">
              <PricingPlans copy={copy} buttons={{ free: "lumen-btn-quiet", pro: "lumen-btn" }} />
            </div>
          </div>
        </section>

        <section aria-labelledby="closing-title" className={`${wrap} ${section} text-center`}>
          <Logo size={56} className="mx-auto" />
          <h2 id="closing-title" className={`mx-auto mt-8 max-w-3xl ${h2} sm:text-5xl`}>
            {c.closing.title}
          </h2>
          <p className={`mx-auto mt-5 max-w-xl ${lead}`}>{c.closing.body}</p>
          <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <Downloads copy={copy} />
          </div>
        </section>

      </main>

      <footer className={`${wrap} flex flex-col gap-8 py-12 text-sm text-(--l-muted) sm:flex-row sm:items-center sm:justify-between`}>
        <div className="flex items-center gap-3">
          <Logo size={22} />
          <span>Terno</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <a href={privacyPath(copy)} className="lumen-footlink">
            {copy.footer.privacy}
          </a>
          <a href={pathIn(copy.lang, "terms")} className="lumen-footlink">
            {copy.footer.terms}
          </a>
          <a href={GITHUB} className="lumen-footlink">
            {copy.footer.source}
          </a>
          <a href={LICENSE_URL} className="lumen-footlink">
            {copy.footer.license}
          </a>
          <a href={copy.nav.languageHref} hrefLang={otherLang} lang={otherLang} className="lumen-footlink">
            {copy.nav.language}
          </a>
          <span>{copy.footer.copyright}</span>
        </div>
      </footer>
    </div>
  );
};
