import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_AI, CALM_DESIGNS, CALM_FREE, CALM_HERO, CALM_WM, privacyPath } from "../parts/calm";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, WaitlistLink } from "../parts/download";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { ProWideShot } from "../parts/pro";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

/**
 * Letter (plan 97, design 5), the calm page (plan 341): one narrow reading column, written like a letter, with lots of
 * space. Picture, short text, picture (the owner, the ninth round): the app under the hero; “What matters” and its parts;
 * the email app's own; the price; the downloads. Every part is a title and a sentence or two with its real picture. Wide
 * pictures break out of the column (`.letter-wide`); section pictures stay in it. Layout and colors: letter.css.
 */

const link = "text-(--l-link) underline decoration-(--l-link)/30 underline-offset-[0.22em] transition-colors duration-100 hover:decoration-(--l-link)";
const quiet = "text-(--l-muted) transition-colors duration-100 hover:text-(--l-ink)";
const button =
  "inline-flex items-center gap-3 rounded-full bg-(--l-ink) py-2.5 pr-6 pl-5 text-[15px] font-medium text-(--l-bg) transition-opacity duration-100 hover:opacity-85";
/** the button's outlined twin, for the second download */
const quietButton =
  "inline-flex items-center gap-3 rounded-full py-2.5 pr-6 pl-5 text-[15px] font-medium text-(--l-ink) shadow-[inset_0_0_0_1px_var(--l-line)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--l-muted)]";
const h2 = "text-[1.875rem] leading-[1.12] font-semibold tracking-[-0.025em] text-balance sm:text-[2.5rem]";
const h3 = "text-[1.3rem] leading-[1.25] font-semibold tracking-[-0.018em] text-balance sm:text-[1.5rem]";
/** a section's space above it: generous, the same everywhere */
const section = "letter-sub mt-32 sm:mt-44";

/** One part of “What matters”: its title, a sentence or two, and its picture under them. */
function Reason({ f, children }: { f: { title: string; body: string }; children?: ReactNode }) {
  return (
    <div className="letter-sub mt-16 sm:mt-20">
      <h3 className={h3}>{f.title}</h3>
      <p className="letter-prose mt-4">{f.body}</p>
      {children}
    </div>
  );
}

/**
 * One of the email app's own parts, a section of its own (its title an h2, set as the parts' titles are): a sentence or
 * two, its links, and its picture under them. `first` keeps a section's space above it; the rest follow as parts do.
 */
function Part({ id, f, first, links, children }: { id: string; f: { title: string; body: string }; first?: boolean; links?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={first ? section : "letter-sub mt-16 sm:mt-20"}>
      <h2 id={`${id}-title`} className={h3}>
        {f.title}
      </h2>
      <p className="letter-prose mt-4">{f.body}</p>
      {links && <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[16px]">{links}</p>}
      {children}
    </section>
  );
}

/** One part of the app from its own section picture (`<part>-detail`), set in the column like a quotation. */
function Detail({ copy, name, wide = "" }: { copy: SiteCopy; name: ShotName; wide?: string }) {
  return (
    <div className={`letter-detail mt-10 ${wide}`}>
      <Shot name={name} copy={copy} sizes={`(min-width: 700px) 640px, ${wide ? "(min-width: 640px) calc(100vw - 2.5rem), 470px" : "calc(100vw - 2.5rem)"}`} className="block h-auto w-full" />
    </div>
  );
}

function Downloads({ copy }: { copy: SiteCopy }) {
  return (
    <>
      <DownloadMac copy={copy} className={button} subClassName="text-[12px] font-normal opacity-65" />
      <DownloadLinux copy={copy} className={quietButton} subClassName="text-[12px] font-normal text-(--l-muted)" />
    </>
  );
}

export const Letter: HomeDesign = ({ copy }) => {
  const c = copy.calm;
  const home = copy.lang === "es" ? "/es/" : "/";
  const other = copy.lang === "en" ? "es" : "en";
  const [promises, followups, people] = CALM_AI;
  const [archive, search, design, local, agents] = CALM_FREE;
  return (
    <div className="letter min-h-dvh bg-(--l-bg) font-system text-(--l-ink)">
      <header className="letter-bar sticky top-0 z-40">
        <a href="#main" className="site-skip">
          {copy.skip}
        </a>
        <div className="mx-auto flex h-12 max-w-[40rem] items-center justify-between px-5 min-[42.5rem]:px-0">
          <a href={home} aria-label={copy.nav.home} className="flex items-center gap-2 text-[15px] font-semibold tracking-[-0.01em]">
            <Logo size={20} />
            <span aria-hidden="true">Terno</span>
          </a>
          <nav className="flex items-center gap-5 text-[14px]">
            <a href="#pricing" className={quiet}>
              {copy.nav.pricing}
            </a>
            <a href={copy.nav.languageHref} hrefLang={other} lang={other} className={quiet}>
              {copy.nav.language}
            </a>
            <a href={`#${DOWNLOAD_ANCHOR}`} className="font-medium text-(--l-link) transition-colors duration-100 hover:text-(--l-ink)">
              {copy.nav.download}
            </a>
          </nav>
        </div>
      </header>

      <main id="main" className="letter-flow pt-24 sm:pt-40">
        <h1 className="text-[2.75rem] leading-[1.02] font-semibold tracking-[-0.04em] text-balance sm:text-[4.25rem]">{c.hero.title}</h1>
        <p className="letter-prose letter-lead mt-8">{c.hero.subtitle}</p>
        <div id={DOWNLOAD_ANCHOR} className="mt-10 flex scroll-mt-20 flex-wrap items-center gap-3">
          <Downloads copy={copy} />
        </div>
        {/* the owner (plan 341, honesty): what's free and what's Pro, right under the promise */}
        <p className="mt-6 text-[15px] leading-relaxed text-(--l-soft)" data-testid="hero-pro">
          {c.hero.note}{" "}
          <a href="#pricing" className={`whitespace-nowrap ${link}`}>
            {copy.pro.seePricing}
          </a>
        </p>
        <p className="mt-2 text-[14px] text-(--l-muted)">
          <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className={link} />
        </p>
        {/* the owner (plan 341): the email app itself first, its Inbox with a conversation open (free: no Pro note) */}
        <figure className="letter-wide mt-16 sm:mt-20" data-testid="hero-shot">
          <Window className="letter-window site-app-window">
            <div className="site-app-shot">
              <Shot name={CALM_HERO} copy={copy} eager sizes="(min-width: 1180px) 1088px, (min-width: 640px) calc(100vw - 2.5rem), 400vw" />
            </div>
          </Window>
        </figure>

        {/* the pain, “What matters” answering it with its picture, then its parts: one line says they run on AI, with Pro */}
        <section id={WM_ANCHOR} aria-labelledby="wm-title" className={`${section} scroll-mt-20`}>
          <h2 id="wm-title" className={h2}>
            {c.problem.title}
          </h2>
          <p className="letter-prose mt-6">{c.problem.body}</p>
          <p className="mt-4 text-[15px] leading-relaxed text-(--l-muted)">
            {c.problem.ai}{" "}
            <a href={`${privacyPath(copy)}#ai`} className={`whitespace-nowrap ${link}`}>
              {c.problem.aiLink}
            </a>
          </p>
          <figure className="letter-wide mt-12">
            <Window className="letter-window site-wm-window">
              <div className="site-wm-shot">
                <Shot name={CALM_WM.shot} copy={copy} sizes="(min-width: 1180px) 1088px, (min-width: 640px) calc(100vw - 2.5rem), 200vw" />
              </div>
            </Window>
          </figure>
          <Reason f={c.reasons[promises.id]}>
            <Detail copy={copy} name={promises.shot} wide="site-wide site-snug" />
          </Reason>
          <Reason f={c.reasons[followups.id]}>
            <Detail copy={copy} name={followups.shot} wide="site-wide" />
          </Reason>
          <Reason f={c.reasons[people.id]}>
            <figure className="letter-wide mt-12">
              <Window className="letter-window site-pro-lead-window">
                <ProWideShot name={people.shot} copy={copy} sizes="(min-width: 1180px) 1088px, (min-width: 640px) calc(100vw - 2.5rem), 200vw" />
              </Window>
            </figure>
          </Reason>
        </section>

        {/* the email app's own (no AI): each a sentence or two and its picture */}
        <Part id={archive.id} f={c.reasons[archive.id]} first>
          {/* whole on a phone too: its right end says the offer covers new mail */}
          <Detail copy={copy} name={archive.shot} />
        </Part>
        <Part id={search.id} f={c.reasons[search.id]}>
          <Detail copy={copy} name={search.shot} />
        </Part>
        <Part id={design.id} f={c.reasons[design.id]}>
          {/* the app's designs: three by two, two by three on a phone */}
          <ul className="letter-wide mt-12 grid grid-cols-2 gap-x-4 gap-y-6 sm:grid-cols-3 sm:gap-5">
            {CALM_DESIGNS.map(([id, name]) => (
              <li key={name}>
                <figure>
                  <Window className="letter-window letter-window-small">
                    <Shot name={name} copy={copy} sizes="(min-width: 1180px) 350px, (min-width: 640px) 31vw, 45vw" />
                  </Window>
                  <figcaption className="letter-caption">{copy.designs[id]}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
        </Part>
        <Part
          id={local.id}
          f={c.reasons[local.id]}
          links={
            <>
              <a href={privacyPath(copy)} className={link}>
                {c.links.privacy}
              </a>
              <a href={GITHUB} className={link}>
                {c.links.code}
              </a>
            </>
          }
        >
          {/* on a phone, legible: its words at the left, the bar running on past the frame */}
          <Detail copy={copy} name={local.shot} wide="site-wide site-tools-none" />
        </Part>
        <Part
          id={agents.id}
          f={c.reasons[agents.id]}
          links={
            <a href={`${privacyPath(copy)}#agents`} className={link}>
              {c.links.agents}
            </a>
          }
        >
          <Detail copy={copy} name={agents.shot} wide="site-tools-none" />
        </Part>

        <section id="pricing" aria-labelledby="pricing-title" className={`${section} scroll-mt-20`}>
          <h2 id="pricing-title" className={h2}>
            {copy.pricing.title}
          </h2>
          <p className="letter-prose mt-6">{copy.pricing.body}</p>
          <div className="letter-wide letter-plans mt-14">
            <PricingPlans copy={copy} buttons={{ free: quietButton, pro: "letter-blue font-medium transition-colors duration-100" }} />
          </div>
        </section>

        <section aria-labelledby="closing-title" className={section}>
          <hr className="mb-14 w-12 border-(--l-ink) sm:mb-20" />
          <h2 id="closing-title" className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[3.5rem]">
            {c.closing.title}
          </h2>
          <p className="letter-prose letter-lead mt-6">{c.closing.body}</p>
          <div className="mt-10 flex flex-wrap items-center gap-3">
            <Downloads copy={copy} />
          </div>
        </section>
      </main>

      <footer className="letter-flow mt-32 pb-28 sm:mt-40">
        <div className="flex flex-col gap-6 border-t border-(--l-line) pt-8 text-[14px] sm:flex-row sm:items-baseline sm:justify-between">
          <p className="flex items-center gap-2 text-(--l-soft)">
            <Logo size={16} />
            <span>Terno</span>
          </p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <li>
              <a href={privacyPath(copy)} className={quiet}>
                {copy.footer.privacy}
              </a>
            </li>
            <li>
              <a href={pathIn(copy.lang, "terms")} className={quiet}>
                {copy.footer.terms}
              </a>
            </li>
            <li>
              <a href={GITHUB} className={quiet}>
                {copy.footer.source}
              </a>
            </li>
            <li>
              <a href={LICENSE_URL} className={quiet}>
                {copy.footer.license}
              </a>
            </li>
            <li>
              <a href={copy.nav.languageHref} hrefLang={other} lang={other} className={quiet}>
                {copy.nav.language}
              </a>
            </li>
            <li className="text-(--l-muted)">{copy.footer.copyright}</li>
          </ul>
        </div>
      </footer>
    </div>
  );
};
