import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_DESIGNS, CALM_HERO, CALM_QUIET, CALM_TRACK, CALM_WM, PERFORMANCE_URL, privacyPath } from "../parts/calm";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, WaitlistLink } from "../parts/download";
import { ChevronRight, Github } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { ProWideShot } from "../parts/pro";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Waitlist } from "../parts/waitlist";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

/**
 * Lumen (plan 97, design 1), the calm page (plan 341): the app's own default design as a website. Warm paper, Figtree,
 * the brand blue used sparingly, centered titles with room around them. The pain, then “What matters” answering it in
 * a large window; what keeps track for you and what stays out of your way, each a few lines beside a real picture;
 * what you can check; the price; the downloads.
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

/** A group's title, centered, with what's under it. */
function Group({ id, title, note, children, className = "" }: { id: string; title: string; note?: string; children: ReactNode; className?: string }) {
  return (
    <section aria-labelledby={id} className={`${section} ${className}`}>
      <div className={wrap}>
        <h2 id={id} className={`mx-auto max-w-3xl text-center ${h2}`}>
          {title}
        </h2>
        {/* a quiet line under the title (plan 341: an AI group says it's Terno Pro's) */}
        {note && (
          <p className="mx-auto mt-4 max-w-2xl text-center text-sm leading-relaxed text-(--l-muted)" data-testid="track-pro">
            {note}
          </p>
        )}
        {children}
      </div>
    </section>
  );
}

/**
 * A reason: its words on one side, its picture on the other; `flip` puts the picture first on wide screens. `first`: the
 * first under its group's title and note, set closer to them (the owner, plan 341: the space read as a picture missing).
 */
function Row({ f, flip, first, children }: { f: { title: string; body: string }; flip?: boolean; first?: boolean; children: ReactNode }) {
  return (
    <div className={`${first ? "mt-14 sm:mt-16" : "mt-20 sm:mt-28"} grid items-center gap-10 lg:grid-cols-12 lg:gap-16`}>
      <div className={`lg:col-span-5 ${flip ? "lg:order-2 lg:col-start-8" : ""}`}>
        <h3 className={h3}>{f.title}</h3>
        <p className={`mt-4 ${lead}`}>{f.body}</p>
      </div>
      <div className={`lg:col-span-7 ${flip ? "lg:order-1 lg:col-start-1" : ""}`}>{children}</div>
    </div>
  );
}

/** A reason's words, centered under or over its picture. */
function Words({ f, className = "" }: { f: { title: string; body: string }; className?: string }) {
  return (
    <div className={`mx-auto max-w-2xl text-center ${className}`}>
      <h3 className={h3}>{f.title}</h3>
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
  const [followups, people] = CALM_TRACK;
  const [archive, search, design] = CALM_QUIET;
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
              <WaitlistLink copy={copy} className="lumen-quietlink underline decoration-(--l-muted) underline-offset-4" />
            </p>
          </div>
          {/* the owner (plan 341): the app itself under the promise, “What matters” as a person sees it, large */}
          <div className="mx-auto mt-16 w-full max-w-[68rem] px-4 sm:mt-20 sm:px-8" data-testid="hero-shot">
            <Window className="lumen-window lumen-window-hero site-wm-window rounded-[14px] sm:rounded-2xl">
              <div className="site-wm-shot">
                <Shot name={CALM_HERO} copy={copy} eager sizes="(min-width: 1088px) 1024px, (min-width: 640px) 92vw, 200vw" />
              </div>
            </Window>
          </div>
        </section>

        {/* the pain, then “What matters” answering it in words (the hero's picture shows it), and a promise of yours as it keeps it */}
        <section id={WM_ANCHOR} aria-labelledby="wm-title" className="lumen-hero scroll-mt-6 overflow-hidden pt-28 pb-8 sm:pt-40">
          <div className={`${wrap} text-center`}>
            <h2 id="wm-title" className={`mx-auto max-w-3xl ${h2}`}>
              {c.problem.title}
            </h2>
            <p className={`mx-auto mt-5 max-w-2xl ${lead}`}>{c.problem.body}</p>
            <p className="mx-auto mt-5 max-w-2xl text-lg leading-relaxed text-pretty">{c.problem.answer}</p>
            <p className="mx-auto mt-5 max-w-2xl text-sm leading-relaxed text-pretty text-(--l-muted)">
              {c.problem.ai}{" "}
              <a href={`${privacyPath(copy)}#ai`} className="lumen-link inline-flex items-center gap-0.5 whitespace-nowrap">
                {c.problem.aiLink}
                <ChevronRight size="1.15em" />
              </a>
            </p>
          </div>
          <div className={wrap}>
            <Row f={c.reasons[CALM_WM.under]} first>
              <div className={stage}>
                <div className={card}>
                  <Section name={CALM_WM.shot} copy={copy} wide="site-wide site-snug" />
                </div>
              </div>
            </Row>
          </div>
        </section>

        <Group id="track-title" title={c.track.title} note={c.track.pro}>
          <Row f={c.reasons[followups.id]} first>
            <div className={stage}>
              <div className={card}>
                <Section name={followups.shot} copy={copy} wide="site-wide" />
              </div>
            </div>
          </Row>
          <div className="mx-auto mt-20 max-w-5xl sm:mt-28">
            <Window className="lumen-window site-pro-lead-window rounded-xl">
              <ProWideShot name={people.shot} copy={copy} sizes="(min-width: 1024px) 1024px, (min-width: 640px) 92vw, 200vw" />
            </Window>
            <Words f={c.reasons[people.id]} className="mt-12" />
          </div>
        </Group>

        <Group id="quiet-title" title={c.quiet.title} className="lumen-band">
          <Row f={c.reasons[archive.id]}>
            <div className={stage}>
              <div className={card}>
                {/* whole on a phone too: its right end says the offer covers new mail */}
                <Section name={archive.shot} copy={copy} />
              </div>
            </div>
          </Row>
          <Row f={c.reasons[search.id]} flip>
            <div className={stage}>
              <div className={`${card} mx-auto max-w-[400px]`}>
                <Section name={search.shot} copy={copy} />
              </div>
            </div>
          </Row>
          <Words f={c.reasons[design.id]} className="mt-24 sm:mt-32" />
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
        </Group>

        <Group id="trust-title" title={c.trust.title}>
          <ul className="mx-auto mt-16 grid max-w-5xl gap-6 md:grid-cols-2">
            {[
              { f: c.trust.local, href: privacyPath(copy) },
              { f: c.trust.code, href: GITHUB },
            ].map(({ f, href }) => (
              <li key={f.title} className="lumen-tile flex flex-col rounded-2xl p-7 sm:p-8">
                <h3 className="text-[1.2rem] leading-snug font-semibold tracking-[-0.015em] text-balance">{f.title}</h3>
                <p className="mt-3 flex-1 text-[0.98rem] leading-relaxed text-pretty text-(--l-muted)">{f.body}</p>
                <p className="mt-5">
                  <a href={href} className="lumen-link inline-flex items-center gap-1.5 text-[0.98rem]">
                    {href === GITHUB && <Github size="1.15em" />}
                    {f.link}
                  </a>
                </p>
              </li>
            ))}
          </ul>
          <div className="mx-auto mt-20 max-w-3xl text-center">
            <h3 className="text-[1.2rem] leading-snug font-semibold tracking-[-0.015em]">{c.trust.numbers.title}</h3>
            <p className="mt-3 text-[0.98rem] leading-relaxed text-pretty text-(--l-muted)">{c.trust.numbers.body}</p>
            <dl className="mt-12 grid gap-10 sm:grid-cols-2 sm:gap-0 sm:divide-x sm:divide-(--l-line)">
              {c.trust.numbers.stats.map((s) => (
                <div key={s.label} className="flex flex-col-reverse items-center gap-2 px-6">
                  <dt className="max-w-[17rem] text-[0.95rem] text-(--l-muted) text-balance">{s.label}</dt>
                  <dd className="text-5xl font-semibold tracking-[-0.03em] text-(--l-fg) tabular-nums sm:text-6xl">{s.value}</dd>
                </div>
              ))}
            </dl>
            <p className="mt-10">
              <a href={PERFORMANCE_URL} className="lumen-link text-[0.98rem]">
                {c.trust.numbers.link}
              </a>
            </p>
          </div>
        </Group>

        <section aria-labelledby="agents-title" className={`${wrap} pb-28 text-center sm:pb-40`}>
          <h2 id="agents-title" className={`mx-auto max-w-3xl ${h2}`}>
            {c.agents.title}
          </h2>
          <p className={`mx-auto mt-5 max-w-2xl ${lead}`}>{c.agents.body}</p>
          <p className="mt-6">
            <a href={`${privacyPath(copy)}#agents`} className="lumen-link text-[0.98rem]">
              {c.agents.link}
            </a>
          </p>
        </section>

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

        <section id="waitlist" aria-labelledby="waitlist-title" className="lumen-band py-20 sm:py-24">
          <div className={`${wrap} grid gap-10 lg:grid-cols-12 lg:gap-16`}>
            <div className="lg:col-span-5">
              <h2 id="waitlist-title" className="text-[1.6rem] leading-[1.15] font-semibold tracking-[-0.02em] sm:text-[1.9rem]">
                {copy.waitlist.title}
              </h2>
              <p className={`mt-4 ${lead}`}>{copy.waitlist.body}</p>
            </div>
            <div className="lg:col-span-7">
              <Waitlist
                copy={copy}
                c={{
                  form: "grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end",
                  label: "text-sm font-medium",
                  input: "lumen-field h-12 rounded-xl px-4 text-base",
                  button: "lumen-btn h-12 justify-self-start rounded-xl px-6 text-[0.98rem]",
                  note: "text-sm text-(--l-muted) sm:col-span-2",
                  status: "text-[0.98rem] font-medium sm:col-span-2",
                }}
              />
            </div>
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
