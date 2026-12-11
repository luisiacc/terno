import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_AI, CALM_EARLY, CALM_FREE, CALM_HERO, CALM_LOOKS, CALM_TRUST, CALM_WM, CLOSING_DOWNLOAD, privacyPath } from "../parts/calm";
import { AgentsArt } from "../parts/agents-art";
import { FAQ_ANCHOR, Faq } from "../parts/faq";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, DownloadWindows, OtherDownloads, PhoneGet, WaitlistLink } from "../parts/download";
import { WINDOWS_STORE } from "../windows";
import { ChevronRight, Github } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

/**
 * Lumen (plan 97, design 1), the calm page (plan 341): the app's own default design as a website. Warm paper, Figtree,
 * the brand blue used sparingly, centered titles with room around them. Picture, short text, picture (the owner, plan
 * 341's ninth round), pain first (the eleventh), in the thirteenth round's order: the app under the hero; two free wins
 * (search, the AI tools' connector); “What matters” in a large window; who can read your mail; the rest of the AI,
 * promises first, each part saying it's Terno Pro's; the free app; the price; the downloads.
 */

const wrap = "mx-auto w-full max-w-6xl px-6 sm:px-8";
const h2 = "text-[2rem] leading-[1.1] font-semibold tracking-[-0.025em] text-balance sm:text-[2.6rem]";
const h3 = "text-[1.35rem] leading-[1.2] font-semibold tracking-[-0.02em] text-balance sm:text-[1.6rem]";
const lead = "text-lg leading-relaxed text-(--l-muted) text-pretty";
const card = "lumen-card overflow-hidden rounded-2xl";
/** a soft tinted stage that a picture sits on, like a product photo */
const stage = "lumen-stage rounded-3xl p-3 sm:p-10";
/** a section's space, the same everywhere (the twelfth round: a third less) */
const section = "py-20 sm:py-28";

/**
 * A part: its words on one side, its picture on the other; `flip` puts the picture first on wide screens. A part of
 * “What matters” is a block under its section (an h3); one of the email app's own is a section of its own (`id`: an h2,
 * set as the parts' titles are), with its links under its words.
 */
function Row({ f, id, flip, links, note, children }: { f: { title: string; body: string }; id?: string; flip?: boolean; links?: ReactNode; note?: string; children: ReactNode }) {
  const Title = id ? "h2" : "h3";
  const Box = id ? "section" : "div";
  return (
    <Box {...(id && { "aria-labelledby": `${id}-title` })} className="mt-14 grid items-center gap-10 sm:mt-20 lg:grid-cols-12 lg:gap-16">
      <div className={`lg:col-span-5 ${flip ? "lg:order-2 lg:col-start-8" : ""}`}>
        <Title {...(id && { id: `${id}-title` })} className={h3}>
          {f.title}
        </Title>
        <p className={`mt-4 ${lead}`}>{f.body}</p>
        {note && (
          <p className="mt-2 text-sm text-(--l-muted)" data-testid="part-pro">
            {note}
          </p>
        )}
        {links && <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[0.98rem]">{links}</p>}
      </div>
      <div className={`lg:col-span-7 ${flip ? "lg:order-1 lg:col-start-1" : ""}`}>{children}</div>
    </Box>
  );
}

/** A part's words, centered under or over its picture; `id` as Row's, `note` its Terno Pro note. */
function Words({ f, id, note, className = "" }: { f: { title: string; body: string }; id?: string; note?: string; className?: string }) {
  const Title = id ? "h2" : "h3";
  return (
    <div className={`mx-auto max-w-2xl text-center ${className}`}>
      <Title {...(id && { id: `${id}-title` })} className={h3}>
        {f.title}
      </Title>
      <p className={`mt-4 ${lead}`}>{f.body}</p>
      {note && (
        <p className="mt-2 text-sm text-(--l-muted)" data-testid="part-pro">
          {note}
        </p>
      )}
    </div>
  );
}

/** The app's window, large, whole at every width (the owner: no phone crops, there's no phone app). */
function AppWindow({ copy, name }: { copy: SiteCopy; name: ShotName }) {
  return (
    <Window className="lumen-window lumen-window-hero rounded-[14px] sm:rounded-2xl">
      <div className="site-app-shot site-tools-none">
        <Shot name={name} copy={copy} sizes="(min-width: 1088px) 1024px, (min-width: 640px) 92vw, calc(100vw - 2rem)" />
      </div>
    </Window>
  );
}

/** One part of the app, from its own section picture (`<part>-detail`), shown whole. */
function Section({ name, copy }: { name: ShotName; copy: SiteCopy }) {
  return (
    <div className="relative site-tools-none">
      <Shot name={name} copy={copy} sizes="(min-width: 1024px) 620px, 92vw" className="block h-auto w-full" />
    </div>
  );
}

/**
 * A place to download (`id` its anchor; the header's Download goes to the nearest, client.ts): on a phone only the link
 * to copy (the thirteenth round), elsewhere the desktop buttons.
 */
function Downloads({ copy, id, className = "" }: { copy: SiteCopy; id: string; className?: string }) {
  return (
    <div id={id} className={`flex scroll-mt-24 flex-col items-center ${className}`} data-downloads>
      <PhoneGet copy={copy} className="max-w-sm text-center" leadClassName="text-lg leading-snug text-pretty" buttonClassName="lumen-btn mt-4 h-12 gap-2 rounded-2xl px-5" />
      <div className="site-desktop-get flex flex-col items-center gap-4 sm:flex-row sm:flex-wrap sm:justify-center">
        <DownloadMac copy={copy} menuClassName="site-mac-center" className="lumen-btn h-14 gap-3 rounded-2xl pr-6 pl-5 text-[1.05rem]" subClassName="text-[0.82rem] font-normal" />
        <OtherDownloads className="flex flex-col items-center gap-4 sm:flex-row sm:flex-wrap sm:justify-center">
          <DownloadWindows copy={copy} className="lumen-btn-quiet h-14 gap-3 rounded-2xl pr-6 pl-5 text-[1.05rem]" subClassName="text-[0.82rem] font-normal text-(--l-muted)" />
          <DownloadLinux copy={copy} className="lumen-btn-quiet h-14 gap-3 rounded-2xl pr-6 pl-5 text-[1.05rem]" subClassName="text-[0.82rem] font-normal text-(--l-muted)" />
        </OtherDownloads>
      </div>
    </div>
  );
}

export const Lumen: HomeDesign = ({ copy }) => {
  const c = copy.calm;
  const otherLang = copy.lang === "es" ? "en" : "es";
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
          {/* the owner (plan 341): no language link up here (it's in the footer) */}
          <a href={`#${FAQ_ANCHOR}`} className="lumen-navlink">
            {copy.nav.faq}
          </a>
          <a href={privacyPath(copy)} className="lumen-navlink max-sm:hidden">
            {copy.nav.privacy}
          </a>
          <a href={GITHUB} aria-label={copy.nav.sourceOnGithub} title={copy.nav.sourceOnGithub} className="lumen-navlink flex items-center max-sm:hidden">
            <Github size={16} aria-hidden />
          </a>
          <a href={`#${DOWNLOAD_ANCHOR}`} data-nearest className="lumen-btn ml-2 h-9 rounded-full px-4 text-[0.9rem]">
            {copy.nav.download}
          </a>
        </nav>
      </header>

      <main id="main">
        <section className="pt-8 sm:pt-12" aria-labelledby="hero-title">
          <div className={`${wrap} flex flex-col items-center text-center`}>
            <h1 id="hero-title" className="max-w-4xl text-[2.9rem] leading-[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-[5rem]">
              {c.hero.title}
            </h1>
            <p className="mt-6 max-w-2xl text-lg leading-relaxed text-(--l-muted) text-balance sm:text-xl">{c.hero.subtitle}</p>
            <Downloads copy={copy} id={DOWNLOAD_ANCHOR} className="mt-8" />
            {/* two short lines (the thirteenth round): trying it beside your own app; what's free and what's Pro */}
            <p className="mt-5 max-w-xl text-[0.98rem] leading-relaxed text-balance" data-testid="hero-try">
              {c.hero.tryIt}
            </p>
            {/* the owner (plan 341, honesty): what's free and what's Pro, right under the promise */}
            <p className="mt-1 max-w-xl text-sm leading-relaxed text-balance text-(--l-muted)" data-testid="hero-pro">
              {c.hero.note}{" "}
              <a href="#pricing" className="lumen-link whitespace-nowrap">
                {copy.pro.seePricing}
              </a>
              {!WINDOWS_STORE && (
                <>
                  {" "}
                  ·{" "}
                  <a href={pathIn(copy.lang, "waitlist")} className="lumen-quietlink whitespace-nowrap underline decoration-(--l-muted) underline-offset-4">
                    {c.hero.windows}
                  </a>
                </>
              )}
            </p>

          </div>
          {/* the owner (plans 341, 377): the email app itself first, its busy Inbox beside “What matters”: its own windows
              on its own paper, so no window around it */}
          <div className="mx-auto mt-10 w-full max-w-[68rem] px-4 sm:mt-12 sm:px-8" data-testid="hero-shot">
            <div className="site-app-shot relative">
              <Shot name={CALM_HERO} copy={copy} eager sizes="(min-width: 1088px) 1024px, (min-width: 640px) 92vw, calc(100vw - 2rem)" />
            </div>
          </div>
        </section>

        {/* two free wins first (the thirteenth round): search across every account, the AI tools' connector for developers */}
        <div className={`${wrap} pb-6`}>
          {CALM_EARLY.map((part, i) => (
            <Row
              key={part.id}
              id={part.id}
              f={c.reasons[part.id]}
              flip={i % 2 === 1}
              links={
                part.id === "agents" && (
                  <a href={`${privacyPath(copy)}#agents`} className="lumen-link">
                    {c.links.agents}
                  </a>
                )
              }
            >
              <div className={stage}>
                {"art" in part ? (
                  <AgentsArt copy={copy} bare />
                ) : (
                  <div className={`${card} ${part.narrow ? "mx-auto max-w-[400px]" : ""}`}>
                    <Section name={part.shot} copy={copy} />
                  </div>
                )}
              </div>
            </Row>
          ))}
        </div>

        {/* “What matters”, the whole story: what needs you listed, opened, marked Done */}
        <section id={WM_ANCHOR} aria-labelledby="wm-title" className="lumen-hero scroll-mt-6 overflow-hidden pt-20 pb-8 sm:pt-28">
          <div className={`${wrap} text-center`}>
            <h2 id="wm-title" className={`mx-auto max-w-3xl ${h2}`}>
              {c.problem.title}
            </h2>
            <p className={`mx-auto mt-5 max-w-2xl ${lead}`}>{c.problem.body}</p>
            <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-pretty text-(--l-muted)" data-testid="part-pro">
              {c.problem.ai}{" "}
              <a href={`${privacyPath(copy)}#ai`} className="lumen-link inline-flex items-center gap-0.5 whitespace-nowrap">
                {c.problem.aiLink}
                <ChevronRight size="1.15em" />
              </a>
            </p>
          </div>
          <div className="mx-auto mt-10 w-full max-w-[68rem] px-4 sm:mt-12 sm:px-8">
            <AppWindow copy={copy} name={CALM_WM.shot} />
          </div>
        </section>

        {/* who can read your mail, beside the doubt (the twelfth round): each in plain words, an account kept from the AI */}
        <section aria-labelledby="trust-title" className={`${wrap} ${section}`}>
          <div className="grid items-center gap-10 lg:grid-cols-12 lg:gap-16">
            <div className="lg:col-span-5">
              <h2 id="trust-title" className={h2}>
                {c.trust.title}
              </h2>
              <ul className={`mt-5 grid gap-3 ${lead}`} data-testid="trust-rows">
                {(["sync", "pro", "agents"] as const).map((k) => (
                  <li key={k}>
                    <strong className="font-semibold text-(--l-fg)">{c.trust.rows[k].label}</strong> {c.trust.rows[k].text}
                  </li>
                ))}
              </ul>
              <p className="mt-5 flex flex-wrap gap-x-5 gap-y-1 text-[0.98rem]">
                <a href={privacyPath(copy)} className="lumen-link">
                  {c.trust.privacy}
                </a>
                <a href={GITHUB} className="lumen-link inline-flex items-center gap-1.5">
                  <Github size="1.15em" />
                  {c.trust.code}
                </a>
              </p>
            </div>
            <div className="lg:col-span-7">
              <div className={stage}>
                <div className={card}>
                  <Section name={CALM_TRUST.shot} copy={copy} />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* the rest of the AI, each part saying it's Terno Pro's */}
        <div className={`${wrap} pt-6 pb-20 sm:pb-28`}>
          {CALM_AI.map(({ id, shots }, i) =>
            id === "people" ? (
              <section key={id} aria-labelledby={`${id}-title`} className="mx-auto mt-14 max-w-5xl sm:mt-20">
                {/* its words over it, as every part's come before its picture */}
                <Words f={c.reasons[id]} id={id} note={c.pro} />
                <div className="mt-10">
                  <AppWindow copy={copy} name={shots[0]} />
                </div>
              </section>
            ) : (
              <Row key={id} id={id} f={c.reasons[id]} note={c.pro} flip={i % 2 === 1}>
                <div className={`${stage} grid gap-4 sm:gap-6`}>
                  {shots.map((shot) => (
                    <div key={shot} className={card}>
                      <Section name={shot} copy={copy} />
                    </div>
                  ))}
                </div>
              </Row>
            ),
          )}
        </div>

        {/* the free app's break: two more looks beside the hero's, large enough to read */}
        <div className={`lumen-band ${section}`}>
          <div className={wrap}>
            <section aria-labelledby="free-title">
              <div className="mx-auto max-w-2xl text-center">
                <h2 id="free-title" className={h2}>
                  {c.free.title}
                </h2>
                <p className={`mt-5 ${lead}`}>{c.free.body}</p>
              </div>
              <ul className="mt-10 grid gap-6 md:grid-cols-2" data-testid="looks">
                {CALM_LOOKS.map(({ id, shot, mode }) => (
                  <li key={id}>
                    <figure>
                      <Window className="lumen-window rounded-xl">
                        <Shot name={shot} copy={copy} show={mode} sizes="(min-width: 1152px) 540px, (min-width: 768px) 46vw, 92vw" />
                      </Window>
                      <figcaption className="mt-3 text-center text-sm font-medium text-(--l-muted)">{c.free.looks[id]}</figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
            </section>
            {CALM_FREE.map(({ id, shot, narrow }, i) => (
              <Row key={id} id={id} f={c.reasons[id]} flip={i % 2 === 1}>
                <div className={stage}>
                  <div className={`${card} ${narrow ? "mx-auto max-w-[400px]" : ""}`}>
                    <Section name={shot} copy={copy} />
                  </div>
                </div>
              </Row>
            ))}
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
            <div className="lumen-plans mt-10">
              <PricingPlans copy={copy} buttons={{ free: "lumen-btn-quiet", pro: "lumen-btn" }} />
            </div>
          </div>
        </section>

        {/* the questions people ask (the owner's follow-up), each a native disclosure, after pricing */}
        <section id={FAQ_ANCHOR} aria-labelledby="faq-title" className={`${wrap} ${section} scroll-mt-6`}>
          <h2 id="faq-title" className={`mx-auto max-w-3xl text-center ${h2}`}>
            {copy.faq.title}
          </h2>
          <Faq
            copy={copy}
            classes={{
              list: "mx-auto mt-10 max-w-3xl border-t border-(--l-line)",
              item: "border-b border-(--l-line)",
              summary: "py-5 text-[1.1rem] font-semibold leading-snug",
              answer: `-mt-1 pb-6 ${lead}`,
            }}
          />
        </section>

        <section aria-labelledby="closing-title" className={`${wrap} ${section} text-center`}>
          <Logo size={56} className="mx-auto" />
          <h2 id="closing-title" className={`mx-auto mt-8 max-w-3xl ${h2} sm:text-5xl`}>
            {c.closing.title}
          </h2>
          <p className={`mx-auto mt-5 max-w-xl ${lead}`}>{c.closing.body}</p>
          <Downloads copy={copy} id={CLOSING_DOWNLOAD} className="mt-8" />
          {!WINDOWS_STORE && (
            <p className="mt-6 text-sm text-(--l-muted)">
              <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className="lumen-quietlink underline decoration-(--l-muted) underline-offset-4" />
            </p>
          )}
        </section>

      </main>

      <footer className={`${wrap} flex flex-col gap-8 py-12 text-sm text-(--l-muted) sm:flex-row sm:items-center sm:justify-between`}>
        <div className="flex items-center gap-3">
          <Logo size={22} />
          <span>Terno</span>
        </div>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <a href="/blog/" hrefLang={copy.lang === "es" ? "en" : undefined} className="lumen-footlink">
            {copy.footer.blog}
          </a>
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
