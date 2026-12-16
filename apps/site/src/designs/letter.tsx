import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { CALM_WM, CLOSING_DOWNLOAD, privacyPath } from "../parts/calm";
import { ThemeGallery } from "../parts/theme-gallery";
import { AgentsAsk } from "../parts/agents-ask";
import { FAQ_ANCHOR, Faq } from "../parts/faq";
import { DOWNLOAD_ANCHOR, PhoneGet, PlatformDownloads, WaitlistLink } from "../parts/download";
import { WINDOWS_STORE } from "../windows";
import { Archive, ArrowDown, Github, Inbox, Keyboard, Mails, NotepadText, Search, Tags } from "../parts/icons";
import { Logo } from "../parts/logo";
import { PricingPlans } from "../parts/pricing";
import { Shot, type ShotName } from "../parts/shot";
import { ShotStage, type StageWidths } from "../parts/stage";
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

const STAGE_WIDTHS: StageWidths = { from: [[1319, "1160px"], [901, "88vw"], [761, "720px"], [640, "calc(100vw - 40px)"]], phone: "calc(100vw - 4rem)" };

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
function Detail({ copy, name }: { copy: SiteCopy; name: ShotName }) {
  return (
    <div className="letter-detail site-tools-none">
      <Shot name={name} copy={copy} sizes="(min-width: 700px) 640px, calc(100vw - 2.5rem)" className="block h-auto w-full" />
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

function Providers({ copy }: { copy: SiteCopy }) {
  return (
    <section className="horizon-providers" aria-labelledby="providers-title">
      <h2 id="providers-title">{copy.horizon.providers}</h2>
      <ul>
        <li><img src="/providers/gmail.svg" alt="" width="32" height="32" />Gmail</li>
        <li><img src="/providers/outlook.png" alt="" width="32" height="32" />Outlook</li>
        <li><img src="/providers/icloud.png" alt="" width="32" height="32" />iCloud</li>
        <li><Mails size={26} aria-hidden />IMAP</li>
      </ul>
      <p data-testid="hero-try">{copy.horizon.keep}</p>
    </section>
  );
}

function Privacy({ copy }: { copy: SiteCopy }) {
  const privacy = copy.horizon.privacy;
  return (
    <section aria-labelledby="trust-title" className="horizon-privacy">
      <h2 id="trust-title">{privacy.title}</h2>
      <ul data-testid="trust-rows">
        {[privacy.local, privacy.optional, privacy.choice].map(item => (
          <li key={item.title}><h3>{item.title}</h3><p>{item.body}</p></li>
        ))}
      </ul>
      <div>
        <a href={privacyPath(copy)} className={link}>{copy.calm.trust.privacy}</a>
        <a href={GITHUB} className={link}>{privacy.source}</a>
      </div>
    </section>
  );
}

const everydayIcons = { search: Search, accounts: Inbox, archive: Archive, rules: Tags, snippets: NotepadText, shortcuts: Keyboard };

function Everyday({ copy }: { copy: SiteCopy }) {
  return (
    <section aria-labelledby="everyday-title" className="horizon-everyday">
      <h2 id="everyday-title">{copy.horizon.everyday}</h2>
      <ul>
        {(Object.keys(everydayIcons) as (keyof typeof everydayIcons)[]).map(key => {
          const Icon = everydayIcons[key];
          const item = copy.horizon.tools[key];
          return (
            <li key={key}>
              <h3 id={`${key}-title`}><Icon size={21} aria-hidden />{item.title}</h3>
              <p>{item.body}</p>
            </li>
          );
        })}
      </ul>
    </section>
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
            <a href={`#${DOWNLOAD_ANCHOR}`} className={button}><ArrowDown size="1.15em" /><span className="hidden sm:inline">{hero.get}</span><span className="sm:hidden">{hero.desktop}</span></a>
            <a href={`#${WM_ANCHOR}`} className="underline decoration-current/40 underline-offset-4">{hero.tour}</a>
          </div>
          <HeroPicture copy={copy} />
        </section>
        <div className="horizon-setup">
          <Downloads copy={copy} id={DOWNLOAD_ANCHOR} className="mt-0" />
          <p className="mt-4 text-[14px] text-(--l-muted)" data-testid="hero-pro">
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
          <Providers copy={copy} />
        </div>
        <div id="features">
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
            {/* Horizon's measure: min(88%, 1160px), and from 900 px down min(100% - 40px, 720px) (horizon.css) */}
            <ShotStage copy={copy} back={CALM_WM.back} front={CALM_WM.front} widths={STAGE_WIDTHS} />
          </section>

          {(["replies", "promises", "ask", "people"] as const).map(id => (
            <Part key={id} id={id} f={{ title: hero.headings[id], body: c.reasons[id].body }} note={c.pro}>
              {id === "promises" ? (
                <>
                  <FollowupExample name="ai-promise" copy={copy} />
                  <FollowupExample name="ai-followups" copy={copy} />
                </>
              ) : id === "people" ? (
                <AppWindow copy={copy} name="ai-people" />
              ) : (
                <Recording name={id === "replies" ? "demo-draft" : "demo-ask"} copy={copy} />
              )}
            </Part>
          ))}
          <Privacy copy={copy} />
          <section aria-labelledby="free-title" className="horizon-wide">
            <h2 id="free-title">{hero.personalize}</h2>
            <p className="horizon-copy">{c.free.body}</p>
            <ThemeGallery copy={copy} />
          </section>
          <Everyday copy={copy} />
          <Part id="agents" f={c.reasons.agents} links={<a href={`${privacyPath(copy)}#agents`} className={link}>{c.links.agents}</a>}>
            <AgentsAsk copy={copy} />
          </Part>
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

        <section aria-labelledby="closing-title" className="horizon-closing">
          <h2 id="closing-title">{hero.closing} <em>{hero.emphasis}</em></h2>
          <p className="horizon-copy">{WINDOWS_STORE ? hero.platforms : hero.platformsWithoutWindows}</p>
          <Downloads copy={copy} id={CLOSING_DOWNLOAD} className="mt-8" />
          {!WINDOWS_STORE && (
            <p className="mt-5 text-[14px] text-(--l-muted)">
              <WaitlistLink copy={copy} href={pathIn(copy.lang, "waitlist")} className={link} />
            </p>
          )}
        </section>
      </main>

      <footer className="pb-12">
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
