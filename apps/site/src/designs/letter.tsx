import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_AI, CALM_EARLY, CALM_FREE, CALM_HERO, CALM_LOOKS, CALM_TRUST, CALM_WM, CLOSING_DOWNLOAD, privacyPath } from "../parts/calm";
import { AgentsArt } from "../parts/agents-art";
import { FAQ_ANCHOR, Faq } from "../parts/faq";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, DownloadWindows, OtherDownloads, PhoneGet, WaitlistLink } from "../parts/download";
import { WINDOWS_STORE } from "../windows";
import { Github } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

/**
 * Letter (plan 97, design 5), the calm page (plan 341): one narrow reading column, written like a letter. Picture, short
 * text, picture (the owner, the ninth round), pain first (the eleventh); the thirteenth round's order: the app under the
 * hero; two free wins (search, the AI tools' connector); “What matters” told whole; who can read your mail; the rest of
 * the AI, promises first, each part saying it's Terno Pro's; the free app; the price; the downloads. Its space a third
 * tighter than before (the twelfth round), so the app shows above the fold on a laptop. Wide pictures break out of the
 * column (`.letter-wide`); section pictures stay in it. Layout and colors: letter.css.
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
/** a section's space above it, the same everywhere (the twelfth round: a third less) */
const section = "letter-sub mt-24 sm:mt-32";
/** a part's, after the one before it */
const sub = "letter-sub mt-14 sm:mt-16";

/**
 * One part of the page, a section of its own (its title an h2, set as a part's): a sentence or two, the quiet note that
 * it's Terno Pro's when it runs on AI, its links, and its pictures under them. `first` gives it a section's space above.
 */
function Part({ id, f, note, first, links, children }: { id: string; f: { title: string; body: string }; note?: string; first?: boolean; links?: ReactNode; children?: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={first ? section : sub}>
      <h2 id={`${id}-title`} className={h3}>
        {f.title}
      </h2>
      <p className="letter-prose mt-4">{f.body}</p>
      {note && (
        <p className="mt-2 text-[14px] text-(--l-muted)" data-testid="part-pro">
          {note}
        </p>
      )}
      {links && <p className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-[16px]">{links}</p>}
      {children}
    </section>
  );
}

/** The app's window, wide, whole at every width (the owner: no phone crops, there's no phone app). */
function AppWindow({ copy, name }: { copy: SiteCopy; name: ShotName }) {
  return (
    <figure className="letter-wide mt-10">
      <Window className="letter-window">
        <div className="site-app-shot site-tools-none">
          <Shot name={name} copy={copy} sizes="(min-width: 1180px) 1088px, calc(100vw - 2.5rem)" />
        </div>
      </Window>
    </figure>
  );
}

/** The hero's picture (plan 377): its own windows on its own paper, so no window around it; wide, whole at every width. */
function HeroPicture({ copy }: { copy: SiteCopy }) {
  return (
    <figure className="letter-wide site-app-shot relative mt-10" data-testid="hero-shot">
      <Shot name={CALM_HERO} copy={copy} eager sizes="(min-width: 1180px) 1088px, calc(100vw - 2.5rem)" />
    </figure>
  );
}

/** One part of the app from its own section picture (`<part>-detail`), set in the column like a quotation; `narrow` near its own size. */
function Detail({ copy, name, narrow }: { copy: SiteCopy; name: ShotName; narrow?: boolean }) {
  return (
    <div className={`letter-detail site-tools-none mt-8 ${narrow ? "max-w-[440px]" : ""}`}>
      <Shot name={name} copy={copy} sizes={narrow ? "(min-width: 480px) 440px, calc(100vw - 2.5rem)" : "(min-width: 700px) 640px, calc(100vw - 2.5rem)"} className="block h-auto w-full" />
    </div>
  );
}

/**
 * A place to download (`id` its anchor; the header's Download goes to the nearest, client.ts): on a phone only the link
 * to copy (the thirteenth round: no file a phone can't open), elsewhere the desktop buttons.
 */
function Downloads({ copy, id, className }: { copy: SiteCopy; id: string; className: string }) {
  return (
    <div id={id} className={`scroll-mt-20 ${className}`} data-downloads>
      <PhoneGet copy={copy} leadClassName="text-[17px] leading-snug text-(--l-ink) text-pretty" buttonClassName={`${button} mt-4`} />
      <div className="site-desktop-get flex flex-wrap items-center gap-3">
        <DownloadMac copy={copy} className={button} subClassName="text-[13px] font-normal opacity-80" />
        <OtherDownloads className="flex flex-wrap items-center gap-3">
          <DownloadWindows copy={copy} className={quietButton} subClassName="text-[13px] font-normal text-(--l-muted)" />
          <DownloadLinux copy={copy} className={quietButton} subClassName="text-[13px] font-normal text-(--l-muted)" />
        </OtherDownloads>
      </div>
    </div>
  );
}

export const Letter: HomeDesign = ({ copy }) => {
  const c = copy.calm;
  const home = copy.lang === "es" ? "/es/" : "/";
  const other = copy.lang === "en" ? "es" : "en";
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
          {/* the owner (plan 341): no language link up here (it's in the footer); Pricing, the questions, Privacy (in the
              footer too, so a phone's bar leaves it out), the code on GitHub, Download */}
          <nav className="flex items-center gap-4 text-[14px] sm:gap-5">
            <a href="#pricing" className={quiet}>
              {copy.nav.pricing}
            </a>
            <a href={`#${FAQ_ANCHOR}`} className={quiet}>
              {copy.nav.faq}
            </a>
            <a href={privacyPath(copy)} className={`max-sm:hidden ${quiet}`}>
              {copy.nav.privacy}
            </a>
            {/* the owner (plan 341): the code on GitHub, an icon beside the links */}
            <a href={GITHUB} aria-label={copy.nav.sourceOnGithub} title={copy.nav.sourceOnGithub} className={`flex items-center max-[23.75rem]:hidden ${quiet}`}>
              <Github size={16} aria-hidden />
            </a>
            <a href={`#${DOWNLOAD_ANCHOR}`} data-nearest className="font-medium text-(--l-link) transition-colors duration-100 hover:text-(--l-ink)">
              {copy.nav.download}
            </a>
          </nav>
        </div>
      </header>

      <main id="main" className="letter-flow pt-10 sm:pt-14">
        <h1 className="text-[2.75rem] leading-[1.02] font-semibold tracking-[-0.04em] text-balance sm:text-[4.25rem]">{c.hero.title}</h1>
        <p className="letter-prose letter-lead mt-6">{c.hero.subtitle}</p>
        <Downloads copy={copy} id={DOWNLOAD_ANCHOR} className="mt-8" />
        {/* two short lines (the thirteenth round): trying it beside your own app, with what it works with; then what's free
            and what's Pro (the price is pricing's), with pricing and, until Windows ships (plan 367), its waitlist's page */}
        <p className="mt-5 text-[15px] leading-relaxed text-(--l-soft)" data-testid="hero-try">
          {c.hero.tryIt}
        </p>
        <p className="mt-1 text-[14px] text-(--l-muted)" data-testid="hero-pro">
          {c.hero.note}{" "}
          <a href="#pricing" className={`whitespace-nowrap ${link}`}>
            {copy.pro.seePricing}
          </a>
          {!WINDOWS_STORE && (
            <>
              {" "}
              ·{" "}
              <a href={pathIn(copy.lang, "waitlist")} className={`whitespace-nowrap ${link}`}>
                {c.hero.windows}
              </a>
            </>
          )}
        </p>
        {/* the owner (plans 341, 377): the email app itself first, its busy Inbox beside “What matters” */}
        <HeroPicture copy={copy} />

        {/* two free wins first (the thirteenth round): search across every account, the AI tools' connector for developers */}
        {CALM_EARLY.map((part, i) => (
          <Part
            key={part.id}
            id={part.id}
            f={c.reasons[part.id]}
            first={i === 0}
            links={
              part.id === "agents" && (
                <a href={`${privacyPath(copy)}#agents`} className={link}>
                  {c.links.agents}
                </a>
              )
            }
          >
            {"art" in part ? <AgentsArt copy={copy} className="mt-10" /> : <Detail copy={copy} name={part.shot} narrow={part.narrow} />}
          </Part>
        ))}

        {/* “What matters”, the whole story: what needs you listed, opened, marked Done */}
        <section id={WM_ANCHOR} aria-labelledby="wm-title" className={`${section} scroll-mt-20`}>
          <h2 id="wm-title" className={h2}>
            {c.problem.title}
          </h2>
          <p className="letter-prose mt-5">{c.problem.body}</p>
          <p className="mt-3 text-[15px] leading-relaxed text-(--l-muted)" data-testid="part-pro">
            {c.problem.ai}{" "}
            <a href={`${privacyPath(copy)}#ai`} className={`whitespace-nowrap ${link}`}>
              {c.problem.aiLink}
            </a>
          </p>
          <AppWindow copy={copy} name={CALM_WM.shot} />
        </section>

        {/* who can read your mail, beside the doubt (the twelfth round): each in plain words, an account kept from the AI */}
        <section aria-labelledby="trust-title" className={section}>
          <h2 id="trust-title" className={h2}>
            {c.trust.title}
          </h2>
          <ul className="letter-prose mt-5 grid gap-3" data-testid="trust-rows">
            {(["sync", "pro", "agents"] as const).map((k) => (
              <li key={k}>
                <strong className="font-semibold text-(--l-ink)">{c.trust.rows[k].label}</strong> {c.trust.rows[k].text}
              </li>
            ))}
          </ul>
          <p className="mt-4 flex flex-wrap gap-x-5 gap-y-1 text-[16px]">
            <a href={privacyPath(copy)} className={link}>
              {c.trust.privacy}
            </a>
            <a href={GITHUB} className={link}>
              {c.trust.code}
            </a>
          </p>
          <Detail copy={copy} name={CALM_TRUST.shot} />
        </section>

        {/* the rest of the AI, each part saying it's Terno Pro's */}
        {CALM_AI.map(({ id, shots }, i) => (
          <Part key={id} id={id} f={c.reasons[id]} note={c.pro} first={i === 0}>
            {shots.map((shot) => (id === "people" ? <AppWindow key={shot} copy={copy} name={shot} /> : <Detail key={shot} copy={copy} name={shot} />))}
          </Part>
        ))}

        {/* the free app's break: two more looks beside the hero's, large enough to read */}
        <section aria-labelledby="free-title" className={section}>
          <h2 id="free-title" className={h2}>
            {c.free.title}
          </h2>
          <p className="letter-prose mt-5">{c.free.body}</p>
          <ul className="letter-wide mt-10 grid gap-6 sm:grid-cols-2 sm:gap-5" data-testid="looks">
            {CALM_LOOKS.map(({ id, shot, mode }) => (
              <li key={id}>
                <figure>
                  <Window className="letter-window letter-window-small">
                    <Shot name={shot} copy={copy} show={mode} sizes="(min-width: 1180px) 534px, (min-width: 640px) 48vw, 100vw" />
                  </Window>
                  <figcaption className="letter-caption">{c.free.looks[id]}</figcaption>
                </figure>
              </li>
            ))}
          </ul>
        </section>
        {CALM_FREE.map(({ id, shot, narrow }) => (
          <Part key={id} id={id} f={c.reasons[id]}>
            <Detail copy={copy} name={shot} narrow={narrow} />
          </Part>
        ))}

        <section id="pricing" aria-labelledby="pricing-title" className={`${section} scroll-mt-20`}>
          <h2 id="pricing-title" className={h2}>
            {copy.pricing.title}
          </h2>
          <p className="letter-prose mt-5">{copy.pricing.body}</p>
          <div className="letter-wide letter-plans mt-10">
            <PricingPlans copy={copy} buttons={{ free: quietButton, pro: "letter-blue font-medium transition-colors duration-100" }} />
          </div>
        </section>

        {/* the questions people ask (the owner's follow-up), each a native disclosure, after pricing */}
        <section id={FAQ_ANCHOR} aria-labelledby="faq-title" className={`${section} scroll-mt-20`}>
          <h2 id="faq-title" className={h2}>
            {copy.faq.title}
          </h2>
          <Faq
            copy={copy}
            classes={{
              list: "mt-8 border-t border-(--l-line)",
              item: "border-b border-(--l-line)",
              summary: "py-4 text-[17px] font-medium leading-snug text-(--l-ink) sm:text-[18px]",
              answer: "letter-prose -mt-1 pb-5 text-[16px]! sm:text-[17px]!",
            }}
          />
        </section>

        <section aria-labelledby="closing-title" className={section}>
          <hr className="mb-10 w-12 border-(--l-ink) sm:mb-14" />
          <h2 id="closing-title" className="text-[2.5rem] leading-[1.05] font-semibold tracking-[-0.035em] text-balance sm:text-[3.5rem]">
            {c.closing.title}
          </h2>
          <p className="letter-prose letter-lead mt-5">{c.closing.body}</p>
          <Downloads copy={copy} id={CLOSING_DOWNLOAD} className="mt-8" />
          {!WINDOWS_STORE && (
            <p className="mt-5 text-[14px] text-(--l-muted)">
              <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className={link} />
            </p>
          )}
        </section>
      </main>

      <footer className="letter-flow mt-24 pb-20 sm:mt-28">
        <div className="flex flex-col gap-6 border-t border-(--l-line) pt-8 text-[14px] sm:flex-row sm:items-baseline sm:justify-between">
          <p className="flex items-center gap-2 text-(--l-soft)">
            <Logo size={16} />
            <span>Terno</span>
          </p>
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <li>
              <a href="/blog/" hrefLang={copy.lang === "es" ? "en" : undefined} className={quiet}>
                {copy.footer.blog}
              </a>
            </li>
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
