import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_AI, CALM_EARLY, CALM_FREE, CALM_TRUST, CALM_WM, CLOSING_DOWNLOAD, privacyPath } from "../parts/calm";
import { ThemeGallery } from "../parts/theme-gallery";
import { AgentsAsk } from "../parts/agents-ask";
import { FAQ_ANCHOR, Faq } from "../parts/faq";
import { DOWNLOAD_ANCHOR, PhoneGet, PlatformDownloads, WaitlistLink } from "../parts/download";
import { WINDOWS_STORE } from "../windows";
import { ArrowDown, Github } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR } from "../parts/what-matters";
import { Window } from "../parts/window";
import { GITHUB, LICENSE_URL, pathIn } from "../site";
import type { HomeDesign } from "./types";

// Horizon (398) is the homepage in Letter's route slot. Secondary pages keep Letter's reading column.
const link = "text-(--l-link) underline decoration-(--l-link)/30 underline-offset-[0.22em] transition-colors duration-100 hover:decoration-(--l-link)";
const quiet = "text-(--l-muted) transition-colors duration-100 hover:text-(--l-ink)";
const button =
  "inline-flex items-center gap-3 rounded-full bg-(--l-ink) py-2.5 pr-6 pl-5 text-[15px] font-medium text-(--l-bg) transition-opacity duration-100 hover:opacity-85";
/** the button's outlined twin, for the other systems' menu */
const quietButton =
  "inline-flex items-center gap-3 rounded-full py-2.5 pr-6 pl-5 text-[15px] font-medium text-(--l-ink) shadow-[inset_0_0_0_1px_var(--l-line)] transition-shadow duration-100 hover:shadow-[inset_0_0_0_1px_var(--l-muted)]";
function Part({ id, f, note, links, children }: { id: string; f: { title: string; body: string }; note?: string; links?: ReactNode; children: ReactNode }) {
  return (
    <section aria-labelledby={`${id}-title`} className={id === "people" ? "horizon-wide" : id === "promises" ? "horizon-story horizon-followups" : "horizon-story"}>
      <div>
        <h2 id={`${id}-title`}>{f.title}</h2>
        <p className="horizon-copy">{f.body}</p>
        {note && <p className="mt-2 text-sm text-(--l-muted)" data-testid="part-pro">{note}</p>}
        {links && <p className="mt-3">{links}</p>}
      </div>
      <div className="horizon-art">{children}</div>
    </section>
  );
}

/** The app's window, wide, whole at every width (the owner: no phone crops, there's no phone app). */
function AppWindow({ copy, name }: { copy: SiteCopy; name: ShotName }) {
  return (
    <figure>
      <Window className="letter-window">
        <div className="site-app-shot site-tools-none">
          <Shot name={name} copy={copy} sizes="(min-width: 1128px) 1088px, calc(100vw - 2.5rem)" />
        </div>
      </Window>
    </figure>
  );
}

function HeroPicture({ copy }: { copy: SiteCopy }) {
  return (
    <figure className="site-app-shot relative" data-testid="hero-shot" data-recording="flow">
      <Window className="letter-window">
        <Shot name="flow" copy={copy} eager sizes="(min-width: 1128px) 1088px, calc(100vw - 2.5rem)" />
        <Playback />
      </Window>
      <figcaption>
        <button type="button" hidden>{copy.horizon.replay}</button>
      </figcaption>
    </figure>
  );
}

function Playback() {
  return (
    <>
      <span data-midpoint className="pointer-events-none absolute top-1/2 left-1/2 size-px" aria-hidden="true" />
      <video muted playsInline preload="none" aria-hidden="true" hidden className="pointer-events-none absolute inset-0 w-full" />
    </>
  );
}

/** One part of the app from its own section picture (`<part>-detail`), set in the column like a quotation; `narrow` near its own size. */
function Detail({ copy, name, narrow }: { copy: SiteCopy; name: ShotName; narrow?: boolean }) {
  return (
    <div className={`letter-detail site-tools-none ${narrow ? "max-w-[440px]" : ""}`}>
      <Shot name={name} copy={copy} sizes={narrow ? "(min-width: 480px) 440px, calc(100vw - 2.5rem)" : "(min-width: 700px) 640px, calc(100vw - 2.5rem)"} className="block h-auto w-full" />
    </div>
  );
}

function FollowupExample({ copy, name }: { copy: SiteCopy; name: keyof SiteCopy["horizon"]["followups"] }) {
  const message = copy.horizon.followups[name];
  return (
    <figure className="followup-example">
      <figcaption>
        <span>{message.to}</span>
        <blockquote>{message.lead}<mark>{message.highlight}</mark>{message.end}</blockquote>
      </figcaption>
      <Detail copy={copy} name={name} />
    </figure>
  );
}

/** The last frame is a normal zoomable screenshot, also available without scripting or motion. */
function Recording({ copy, name }: { copy: SiteCopy; name: "demo-draft" | "demo-ask" }) {
  return (
    <figure data-recording={name}>
      <div className="letter-detail site-tools-none">
        <Shot name={name} copy={copy} sizes="(min-width: 700px) 640px, calc(100vw - 2.5rem)" className="block h-auto w-full" />
        <Playback />
      </div>
      <figcaption className="mt-3 flex items-start justify-between gap-3 text-sm text-(--l-muted)">
        <details>
          <summary className="w-fit cursor-pointer py-1 hover:text-(--l-ink)">{copy.horizon.transcript}</summary>
          <p className="mt-2 leading-relaxed whitespace-pre-line text-(--l-soft)">{copy.horizon.recordings[name]}</p>
        </details>
        <button type="button" hidden className="cursor-pointer py-1 text-(--l-link) hover:underline">{copy.horizon.replay}</button>
      </figcaption>
    </figure>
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
      <PlatformDownloads copy={copy} className="site-desktop-get flex flex-wrap justify-center items-center gap-3" main={button} mainSub="text-[13px] font-normal opacity-80" quiet={quietButton} quietSub="text-[13px] font-normal text-(--l-muted)" othersMenu="site-menu-end" />
    </div>
  );
}

export const Letter: HomeDesign = ({ copy }) => {
  const c = copy.calm;
  const countEnd = c.problem.title.indexOf(". ") + 2;
  const hero = copy.horizon;
  const home = copy.lang === "es" ? "/es/" : "/";
  const other = copy.lang === "en" ? "es" : "en";
  return (
    <div className="horizon font-geist">
      <header>
        <a href="#main" className="site-skip">{copy.skip}</a>
        <a href={home} aria-label={copy.nav.home} className="horizon-brand"><Logo size={30} />Terno</a>
        <nav>
          <a href="#features" className="max-md:hidden">{copy.nav.features}</a>
          <a href="#pricing">{copy.nav.pricing}</a>
          <a href={`#${FAQ_ANCHOR}`}>{copy.nav.faq}</a>
          <a href={privacyPath(copy)} className="max-sm:hidden">{copy.nav.privacy}</a>
          <a href={GITHUB} aria-label={copy.nav.sourceOnGithub} title={copy.nav.sourceOnGithub} className="max-[380px]:hidden">
            <Github size={16} aria-hidden />
          </a>
          <a href={`#${DOWNLOAD_ANCHOR}`} data-nearest className="horizon-download">{copy.nav.download}</a>
        </nav>
      </header>
      <main id="main">
        <section className="horizon-hero" aria-labelledby="hero-title">
          <h1 id="hero-title">{hero.title} <em>{hero.emphasis}</em></h1>
          <p>{hero.subtitle}</p>
          <div className="horizon-actions">
            <a href={`#${DOWNLOAD_ANCHOR}`} className={button}><ArrowDown size="1.15em" />{hero.get}</a>
            <a href={`#${WM_ANCHOR}`} className="underline decoration-current/40 underline-offset-4">{hero.tour}</a>
          </div>
          <HeroPicture copy={copy} />
        </section>
        <div className="horizon-setup">
          <Downloads copy={copy} id={DOWNLOAD_ANCHOR} className="mt-0" />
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
        </div>
        <div id="features">
          {/* two free wins first (the thirteenth round): search across every account, the AI tools' connector for developers */}
          {CALM_EARLY.map((part) => (
            <Part
              key={part.id}
              id={part.id}
              f={c.reasons[part.id]}
              links={
                part.id === "agents" && (
                  <a href={`${privacyPath(copy)}#agents`} className={link}>
                    {c.links.agents}
                  </a>
                )
              }
            >
              {"art" in part ? <AgentsAsk copy={copy} /> : <Detail copy={copy} name={part.shot} narrow={part.narrow} />}
            </Part>
          ))}

          {/* “What matters”, the whole story: what needs you listed, opened, marked Done */}
          <section id={WM_ANCHOR} aria-labelledby="wm-title" className="horizon-wide">
            <h2 id="wm-title">
              {c.problem.title.slice(0, countEnd)}<span className={copy.lang === "en" ? "inline-block" : undefined}>{c.problem.title.slice(countEnd)}</span>
            </h2>
            <p className="horizon-copy">{c.problem.body}</p>
            <p className="mt-3 text-[15px] leading-relaxed text-(--l-muted)" data-testid="part-pro">
              {c.problem.ai}{" "}
              <a href={`${privacyPath(copy)}#ai`} className={`whitespace-nowrap ${link}`}>
                {c.problem.aiLink}
              </a>
            </p>
            <AppWindow copy={copy} name={CALM_WM.shot} />
          </section>

          {/* who can read your mail, beside the doubt (the twelfth round): each in plain words, an account kept from the AI */}
          <section aria-labelledby="trust-title" className="horizon-story">
            <div>
              <h2 id="trust-title">{c.trust.title}</h2>
              <ul className="horizon-copy grid gap-3" data-testid="trust-rows">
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
            </div>
            <Detail copy={copy} name={CALM_TRUST.shot} />
          </section>

          {/* the rest of the AI, each part saying it's Terno Pro's */}
          {CALM_AI.map(({ id, shots }) => (
            <Part key={id} id={id} f={c.reasons[id]} note={c.pro}>
              {id === "promises" ? (
                shots.map((name) => <FollowupExample key={name} name={name} copy={copy} />)
              ) : id === "replies" || id === "ask" ? (
                <Recording name={id === "replies" ? "demo-draft" : "demo-ask"} copy={copy} />
              ) : (
                shots.map((shot) => <AppWindow key={shot} copy={copy} name={shot} />)
              )}
            </Part>
          ))}

          <section aria-labelledby="free-title" className="horizon-wide">
            <h2 id="free-title">{c.free.title}</h2>
            <p className="horizon-copy">{c.free.body}</p>
            <ThemeGallery copy={copy} />
          </section>
          {CALM_FREE.map(({ id, shot, narrow }) => (
            <Part key={id} id={id} f={c.reasons[id]}>
              <Detail copy={copy} name={shot} narrow={narrow} />
            </Part>
          ))}
        </div>

        <section id="pricing" aria-labelledby="pricing-title" className="horizon-wide">
          <h2 id="pricing-title">{copy.pricing.title}</h2>
          <p className="horizon-copy">{copy.pricing.body}</p>
          <div className="letter-plans mt-10 text-left">
            <PricingPlans copy={copy} buttons={{ free: quietButton, pro: "letter-blue font-medium transition-colors duration-100" }} />
          </div>
        </section>

        {/* the questions people ask (the owner's follow-up), each a native disclosure, after pricing */}
        <section id={FAQ_ANCHOR} aria-labelledby="faq-title">
          <h2 id="faq-title">{copy.faq.title}</h2>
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

        <section aria-labelledby="closing-title" className="horizon-wide">
          <h2 id="closing-title">{c.closing.title}</h2>
          <p className="horizon-copy">{c.closing.body}</p>
          <Downloads copy={copy} id={CLOSING_DOWNLOAD} className="mt-8" />
          {!WINDOWS_STORE && (
            <p className="mt-5 text-[14px] text-(--l-muted)">
              <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className={link} />
            </p>
          )}
        </section>
      </main>

      <footer className="mt-24 pb-20 sm:mt-28">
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
