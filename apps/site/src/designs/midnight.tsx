import { Rich } from "../parts/rich";
import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { DOWNLOAD_ANCHOR, DownloadLinux, DownloadMac, WaitlistLink } from "../parts/download";
import { Check, ChevronRight, Download, Github, Inbox, Languages, Mails, Search, Sun, Users, X } from "../parts/icons";
import { FREE_POINTS, PRO_POINTS } from "../parts/pricing";
import { Kbd } from "../parts/kbd";
import { Logo } from "../parts/logo";
import { AgentSession, agentsPrivacyLink } from "../parts/agents";
import { PRO_LEAD, PRO_PAIRS, PRO_PEOPLE, Peek, ProReplyShot, ProWideShot, proPrivacyLink } from "../parts/pro";
import { DESIGN_SHOTS, Shot, type ShotName } from "../parts/shot";
import { WM_ANCHOR, WM_BENEFITS, WM_SHOT, WhatMattersNews } from "../parts/what-matters";
import { Waitlist } from "../parts/waitlist";
import { Window } from "../parts/window";
import { GITHUB, LANGUAGES, LICENSE_URL, pathIn, type Route } from "../site";
import type { HomeDesign } from "./types";

/**
 * Midnight (plan 97, design 3): dark first, keyboard first. Keycaps are the visual language; Geist for text, Geist
 * Mono for numbers and keys. A crisp white/zinc variant follows the system when it is light.
 */

type FeatureId = keyof SiteCopy["features"];
type Feature = Pick<SiteCopy["features"][FeatureId], "title" | "body" | "points">;

const wrap = "mx-auto w-full max-w-6xl px-5 sm:px-8";
const mono = "font-mono text-[0.72rem] uppercase tracking-[0.14em]";
const link = "rounded-md text-(--mn-muted) transition-colors duration-100 hover:text-(--mn-fg)";

/**
 * The header's language menu: a disclosure (complete without the script, which only adds Esc and a click outside to
 * close it) listing every language by its own name, the current one checked.
 */
function LanguageMenu({ copy, route }: { copy: SiteCopy; route: Route }) {
  const page = route.page === "404" ? "home" : route.page;
  return (
    <details data-menu className="mn-menu relative">
      <summary aria-label={copy.nav.languageMenu} title={copy.nav.languageMenu} className="mn-iconbtn">
        <Languages size={16} />
      </summary>
      <ul className="mn-menu-list absolute top-full right-0 mt-2 min-w-40 p-1">
        {LANGUAGES.map(({ lang, name }) => {
          const current = lang === copy.lang;
          return (
            <li key={lang}>
              <a href={pathIn(lang, page)} lang={lang} hrefLang={lang} aria-current={current ? "page" : undefined} className="mn-menu-item">
                {name}
                {current && <Check size={16} className="text-(--mn-accent)" />}
              </a>
            </li>
          );
        })}
      </ul>
    </details>
  );
}

/** A key as a keycap; `big` is the closing section's. */
function Cap({ k, big }: { k: string; big?: boolean }) {
  return <Kbd className={big ? "mn-cap mn-cap-big" : "mn-cap"}>{k}</Kbd>;
}

/** One part of the app (the list, a snackbar, ⌘K), from its own section picture (`<part>-detail`), shown whole. */
function Section({ name, copy, sizes, className = "mt-auto" }: { name: ShotName; copy: SiteCopy; sizes: string; className?: string }) {
  return (
    <div className={`relative overflow-hidden rounded-xl border border-(--mn-line) bg-(--mn-shot) ${className}`}>
      <Shot name={name} copy={copy} sizes={sizes} className="block h-auto w-full" />
    </div>
  );
}

/** what the Mac keeps, each with its icon */
const KEPT = { mail: Inbox, contacts: Users, index: Search } as const satisfies Record<keyof SiteCopy["features"]["local"]["map"]["kept"], unknown>;

/**
 * Where your mail lives, as a picture that takes the card's height (it sits beside the unified inbox): your computer and what
 * it keeps, a wire straight down to your mail servers, and beside the wire, where a server of ours would sit, none. The
 * card's words say the same, so it's hidden from screen readers.
 */
function LocalMap({ m }: { m: SiteCopy["features"]["local"]["map"] }) {
  return (
    <div className="mt-auto flex flex-1 flex-col" aria-hidden="true" data-local-map>
      <div className="rounded-xl border border-(--mn-line) bg-(--mn-raised) p-5">
        <p className="flex items-center gap-3 font-medium text-(--mn-fg)">
          <span className="mn-node">
            <Logo size={28} />
          </span>
          {m.computer}
        </p>
        <ul className="mt-4 divide-y divide-(--mn-line) border-t border-(--mn-line) text-sm text-(--mn-muted)">
          {(Object.keys(KEPT) as (keyof typeof KEPT)[]).map((k) => {
            const Icon = KEPT[k];
            return (
              <li key={k} className="flex items-center gap-3 py-2.5 last:pb-0">
                <Icon size="1.15em" className="text-(--mn-dim)" />
                {m.kept[k]}
              </li>
            );
          })}
        </ul>
      </div>
      {/* the boxes' own border and padding, then the nodes' track: the wire runs from one node to the other, and what's
          beside it starts on the boxes' text line */}
      <div className="flex min-h-28 flex-1 gap-3 border-x border-transparent px-5">
        <span className="mn-track">
          <span className="mn-wire-v" />
        </span>
        <span className="flex flex-col justify-center gap-3 py-5">
          <span className="font-mono text-[0.72rem] text-(--mn-dim)">{m.link}</span>
          <span className="flex items-center gap-2.5 self-start rounded-lg border border-dashed border-(--mn-line) px-3.5 py-2.5 font-mono text-[0.72rem] text-pretty text-(--mn-dim)">
            <X size="1.15em" className="shrink-0" />
            {m.ours}
          </span>
        </span>
      </div>
      <div className="flex items-center gap-3 rounded-xl border border-(--mn-line) bg-(--mn-raised) p-5">
        <span className="mn-node">
          <Mails size={18} />
        </span>
        <span>
          <span className="block font-medium text-(--mn-fg)">{m.servers}</span>
          <span className="mt-0.5 block font-mono text-[0.72rem] text-(--mn-dim)">{m.providers}</span>
        </span>
      </div>
    </div>
  );
}

function Card({ f, className = "", children }: { f: Feature; className?: string; children?: ReactNode }) {
  return (
    <article className={`mn-card flex flex-col gap-8 bg-(--mn-bg) p-6 sm:p-8 ${className}`}>
      <div>
        <h3 className="mt-4 text-xl font-semibold tracking-tight text-balance text-(--mn-fg) sm:text-2xl">{f.title}</h3>
        <p className="mt-3 max-w-prose leading-relaxed text-pretty text-(--mn-muted)">{f.body}</p>
        {f.points.length > 0 && (
          <ul className="mt-5 grid gap-2 font-mono text-[0.8rem] text-(--mn-muted)">
            {f.points.map((p) => (
              <li key={p} className="flex items-start gap-2.5">
                <Check size="1.15em" className="mt-px shrink-0 text-(--mn-accent)" />
                {p}
              </li>
            ))}
          </ul>
        )}
      </div>
      {children}
    </article>
  );
}

/**
 * Terno Pro (plan 97), first after the hero (the owner, 2026-11-30): the title and one paragraph (no label above it:
 * "they look very AI"; the price is Pricing's), “What matters” as its lead (plan 224), then the same hairline grid as the features: the drafted reply
 * across it, its reading pane beside its words, Ask and Follow-ups, People across it (plan 288), the digest and summaries,
 * then what AI sends and the own-key note. Violet marks it as Pro, as quietly as the blue marks the rest.
 */
function Pro({ copy }: { copy: SiteCopy }) {
  const p = copy.pro;
  const privacyAi = proPrivacyLink(copy);
  // the owner (2026-11-30): the drafted reply's picture is its reading pane, beside its words, so the draft reads at once
  const reply = (
    <Card key={PRO_LEAD.id} f={p[PRO_LEAD.id]} className="md:col-span-2 md:grid md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] md:items-center md:gap-12">
      <div className="relative">
        <div className="mn-glow mn-pro-glow" aria-hidden="true" />
        <div className="relative overflow-hidden rounded-xl border border-(--mn-line) bg-(--mn-shot)">
          <ProReplyShot copy={copy} sizes="(min-width: 1200px) 560px, (min-width: 768px) 50vw, 90vw" />
        </div>
      </div>
    </Card>
  );
  const wide = ({ id, shot }: typeof PRO_PEOPLE) => (
    <Card key={id} f={p[id]} className="md:col-span-2">
      <div className="relative mt-2">
        <div className="mn-glow mn-pro-glow" aria-hidden="true" />
        <div className="relative overflow-hidden rounded-xl border border-(--mn-line) bg-(--mn-shot)">
          <ProWideShot name={shot} copy={copy} sizes="(min-width: 1200px) 1024px, (min-width: 640px) 90vw, 200vw" />
        </div>
      </div>
    </Card>
  );
  const small = ({ id, shot }: (typeof PRO_PAIRS)[number][number]) => (
    <Card key={id} f={p[id]}>
      <Peek name={shot} copy={copy} sizes="(min-width: 768px) 440px, 84vw" className="mn-pro-stage mt-auto rounded-xl border border-(--mn-line) pt-[6%]" frameClassName="mn-pro-frame" />
    </Card>
  );
  return (
    <section id="pro" className={`${wrap} mt-28 scroll-mt-20 sm:mt-36`} aria-labelledby="mn-pro">
      <div className="max-w-2xl">
        <h2 id="mn-pro" className="text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-5xl">
          {p.title}
        </h2>
        <p className="mt-5 max-w-xl text-lg leading-relaxed text-pretty text-(--mn-muted)">{p.body}</p>
      </div>

      <WhatMatters copy={copy} />

      <div className="mn-grid mt-16 grid gap-px overflow-hidden rounded-2xl border border-(--mn-line) bg-(--mn-line) md:grid-cols-2">
        {reply}
        {PRO_PAIRS[0].map(small)}
        {wide(PRO_PEOPLE)}
        {PRO_PAIRS[1].map(small)}
      </div>

      <div className="mt-10 max-w-3xl">
        <p className="text-[1.05rem] leading-relaxed text-pretty text-(--mn-fg)">{p.privacy}</p>
        {/* the owner (2026-11-30): one paragraph under Pro's title; the own-key note and the way to Pricing close the section */}
        <p className="mt-3 text-sm leading-relaxed text-pretty text-(--mn-dim)" data-testid="pro-own-key">
          {p.ownKey}{" "}
          <a href="#pricing" className="inline-flex items-center gap-0.5 rounded-md whitespace-nowrap text-(--mn-muted) underline decoration-(--mn-line) underline-offset-4 transition-colors duration-100 hover:text-(--mn-fg) hover:decoration-(--mn-muted)">
            {p.seePricing}
            <ChevronRight size="1.15em" />
          </a>{" "}
          <a href={privacyAi.href} className="inline-flex items-center gap-0.5 rounded-md whitespace-nowrap text-(--mn-muted) underline decoration-(--mn-line) underline-offset-4 transition-colors duration-100 hover:text-(--mn-fg) hover:decoration-(--mn-muted)">
            {privacyAi.label}
            <ChevronRight size="1.15em" />
          </a>
        </p>
      </div>
    </section>
  );
}

/**
 * Pricing (the owner, 2026-11-30), laid out like BoardUI's pricing in Midnight's own dark: each plan an outer card on
 * the raised surface holding two inner cards on the page's color, who it's for on top and what's in it below, with
 * the price and one full-width button between them. Pro's plan has one accent, the primary button's blue (its wash,
 * hairline, chip and the tile of its mark: the app's Sun of “What matters”). The lists' order and icons are parts/pricing.tsx's.
 */
function Pricing({ copy }: { copy: SiteCopy }) {
  const p = copy.pricing;
  const inner = "mn-plan-panel rounded-[1.375rem]";
  const row = "flex items-start gap-3";
  const icon = "mt-0.5 shrink-0 text-(--mn-dim)";
  return (
    <section id="pricing" className={`${wrap} mt-28 scroll-mt-20 sm:mt-36`} aria-labelledby="mn-pricing">
      <div className="mx-auto max-w-2xl text-center">
        <h2 id="mn-pricing" className="text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-5xl">
          {p.title}
        </h2>
        <p className="mx-auto mt-5 max-w-xl text-lg leading-relaxed text-pretty text-(--mn-muted)">{p.body}</p>
      </div>

      <div className="mx-auto mt-14 grid max-w-4xl gap-5 md:grid-cols-2">
        <article className="mn-plan flex flex-col rounded-[1.75rem] p-2" aria-labelledby="mn-plan-free" data-testid="plan-free">
          <div className={`${inner} p-6`}>
            <span className="mn-plan-mark" aria-hidden="true">
              <Inbox size={18} />
            </span>
            <h3 id="mn-plan-free" className="mt-4 text-2xl font-semibold tracking-tight text-(--mn-fg)">
              {p.free.name}
            </h3>
            <p className="mt-1.5 leading-relaxed text-pretty text-(--mn-muted)">{p.free.blurb}</p>
          </div>
          <div className="flex items-center gap-3 px-5 pt-7">
            <span className="text-5xl font-semibold tracking-[-0.04em] text-(--mn-fg)" data-testid="plan-price">
              {p.free.price}
            </span>
            <span className="flex flex-col text-[0.8rem] leading-snug">
              <span className="text-(--mn-muted)">{p.free.per}</span>
              <span className="text-(--mn-dim)">{p.free.note}</span>
            </span>
          </div>
          <a href={`#${DOWNLOAD_ANCHOR}`} className="mn-btn mn-btn-ghost mx-3 mt-6 h-12 justify-center gap-2 rounded-full text-[0.95rem]">
            <Download size="1.15em" />
            {p.free.cta}
          </a>
          <div className={`${inner} mt-6 flex-1 p-6`}>
            <ul role="list" className="grid gap-3.5 text-[0.95rem] leading-snug text-(--mn-muted)">
              {FREE_POINTS.map(([id, Icon]) => (
                <li key={id} className={row}>
                  <Icon size="1.15em" className={icon} />
                  <span>{p.free.points[id]}</span>
                </li>
              ))}
            </ul>
          </div>
        </article>

        <article className="mn-plan mn-plan-pro flex flex-col rounded-[1.75rem] p-2" aria-labelledby="mn-plan-pro" data-testid="plan-pro">
          <div className={`${inner} relative p-6`}>
            {/* the app's own mark for “What matters”, what Pro is for (not the sparkles every AI product wears) */}
            <span className="mn-plan-mark mn-plan-mark-pro" aria-hidden="true">
              <Sun size={18} />
            </span>
            <span className="mn-plan-chip absolute top-6 right-6 rounded-full px-3 py-1 text-[0.78rem] font-medium" data-testid="plan-save">
              {p.pro.save}
            </span>
            <h3 id="mn-plan-pro" className="mt-4 text-2xl font-semibold tracking-tight text-(--mn-fg)">
              {p.pro.name}
            </h3>
            <p className="mt-1.5 leading-relaxed text-pretty text-(--mn-muted)">{p.pro.blurb}</p>
          </div>
          <div className="flex items-center gap-3 px-5 pt-7">
            <span className="text-5xl font-semibold tracking-[-0.04em] text-(--mn-fg)" data-testid="plan-price">
              {p.pro.price}
            </span>
            <span className="flex flex-col text-[0.8rem] leading-snug">
              <span className="text-(--mn-muted)" data-testid="plan-per">
                {p.pro.per}
              </span>
              <span className="text-(--mn-dim)" data-testid="plan-yearly">
                {p.pro.yearly}
              </span>
            </span>
          </div>
          <a href={`#${DOWNLOAD_ANCHOR}`} className="mn-btn mn-btn-primary mx-3 mt-6 h-12 justify-center gap-2 rounded-full text-[0.95rem]">
            <Download size="1.15em" />
            {p.pro.cta}
          </a>
          <div className={`${inner} mt-6 flex-1 p-6`}>
            <ul role="list" className="grid gap-3.5 text-[0.95rem] leading-snug text-(--mn-muted)">
              {PRO_POINTS.map(([id, Icon]) => (
                <li key={id} className={row} data-testid={id === "guarantee" ? "pro-guarantee" : undefined}>
                  <Icon size="1.15em" className={id === "everything" ? "mt-0.5 shrink-0 text-(--mn-accent)" : icon} />
                  <span className={id === "everything" ? "text-(--mn-fg)" : undefined}>
                    <Rich text={p.pro.points[id]} />
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </article>
      </div>
    </section>
  );
}

/**
 * “What matters” (plan 224), Pro's lead: what it is and why, the feed large in its window, the four benefits on the
 * features' hairline grid, then Done and the clear day. It runs on AI, so it lives in Pro, whose notes say how.
 */
function WhatMatters({ copy }: { copy: SiteCopy }) {
  const w = copy.whatMatters;
  return (
    <div id={WM_ANCHOR} className="mt-14 scroll-mt-20">
      <div className="max-w-3xl">
        <h3 className="text-2xl font-semibold tracking-[-0.025em] text-balance sm:text-4xl">{w.title}</h3>
        <p className="mt-4 max-w-2xl text-lg leading-relaxed text-pretty text-(--mn-muted)">{w.body}</p>
      </div>

      <div className="relative mt-10">
        <div className="mn-glow mn-pro-glow" aria-hidden="true" />
        <Window className="mn-window site-wm-window relative rounded-xl">
          <div className="site-wm-shot">
            <Shot name={WM_SHOT} copy={copy} sizes="(min-width: 1200px) 1088px, (min-width: 640px) 94vw, 200vw" />
          </div>
        </Window>
      </div>

      <ul className="mn-grid mt-10 grid gap-px overflow-hidden rounded-2xl border border-(--mn-line) bg-(--mn-line) sm:grid-cols-2 lg:grid-cols-4">
        {WM_BENEFITS.map((id) => (
          <li key={id} className="bg-(--mn-bg) p-6 sm:p-7">
            <h4 className="text-lg font-semibold tracking-tight text-balance text-(--mn-fg)">{w.benefits[id].title}</h4>
            <p className="mt-2.5 text-[0.95rem] leading-relaxed text-pretty text-(--mn-muted)">{w.benefits[id].body}</p>
          </li>
        ))}
      </ul>

      <div className="mt-8 max-w-3xl">
        <p className="text-[1.05rem] leading-relaxed text-pretty text-(--mn-fg)">{w.done}</p>
        <p className="mt-3 text-sm leading-relaxed text-pretty text-(--mn-dim)">{w.foot}</p>
      </div>
    </div>
  );
}

export const Midnight: HomeDesign = ({ copy, route }) => {
  const f = copy.features;
  const privacy = copy.lang === "es" ? "/es/privacy/" : "/privacy/";
  const home = copy.lang === "es" ? "/es/" : "/";
  // the hero's keys: ⌘K, E, L, /
  const half = "(min-width: 1024px) 512px, (min-width: 768px) 45vw, 90vw";
  // a wide section keeps 470px on a phone (site-wide)
  const halfWide = "(min-width: 1024px) 512px, (min-width: 768px) 45vw, (min-width: 640px) 90vw, 470px";

  return (
    <div className="mn min-h-dvh bg-(--mn-bg) font-geist text-(--mn-fg)">
      <header className="mn-header sticky top-0 z-40 border-b border-(--mn-line)">
        {/* inside the banner so axe's every-content-in-a-landmark holds */}
        <a href="#main" className="site-skip">
          {copy.skip}
        </a>
        <div className={`${wrap} flex h-14 items-center justify-between gap-4`}>
          <a href={home} className="flex items-center gap-2.5 rounded-md font-semibold tracking-tight" aria-label={copy.nav.home}>
            <Logo size={24} />
            <span aria-hidden="true">Terno</span>
          </a>
          <div className="flex items-center gap-5">
            <nav aria-label={copy.nav.home} className="flex items-center gap-5 text-sm max-sm:hidden">
              <a href="#pro" className={link}>
                {copy.nav.pro}
              </a>
              <a href="#features" className={link}>
                {copy.nav.features}
              </a>
              <a href="#pricing" className={link}>
                {copy.nav.pricing}
              </a>
              <a href={privacy} className={link}>
                {copy.nav.privacy}
              </a>
            </nav>
            <div className="flex items-center gap-1">
              <a href={GITHUB} aria-label={copy.nav.sourceOnGithub} title={copy.nav.sourceOnGithub} className="mn-iconbtn">
                <Github size={16} />
              </a>
              <LanguageMenu copy={copy} route={route} />
              <a href={`#${DOWNLOAD_ANCHOR}`} className="mn-btn mn-btn-primary ml-2 h-8 px-3 text-[0.8rem]">
                {copy.nav.download}
              </a>
            </div>
          </div>
        </div>
      </header>

      <main id="main">
        {/* hero */}
        <section className="mn-hero relative overflow-hidden">
          <div className={`${wrap} relative pt-20 text-center sm:pt-28`}>
            <WhatMattersNews
              copy={copy}
              className="mn-news inline-flex max-w-full items-center gap-2.5 rounded-full border border-(--mn-line) bg-(--mn-raised) py-1 pr-3 pl-1 text-left text-sm text-(--mn-muted) transition-colors duration-100 hover:text-(--mn-fg)"
              tagClassName={`${mono} mn-pro-chip shrink-0 rounded-full px-2 py-1 text-[0.62rem] leading-none`}
            />
            <h1 className="mx-auto mt-7 max-w-4xl text-[2.6rem] leading-[1.02] font-semibold tracking-[-0.035em] text-balance sm:text-6xl lg:text-7xl">
              <span className="mn-title">{copy.hero.title}</span>
            </h1>
            <p className="mx-auto mt-6 max-w-2xl text-lg leading-relaxed text-balance text-(--mn-muted)">{copy.hero.subtitle}</p>
            <div id={DOWNLOAD_ANCHOR} className="mt-9 flex scroll-mt-28 flex-col items-center justify-center gap-3 sm:flex-row">
              <DownloadMac copy={copy} className="mn-btn mn-btn-primary h-12 gap-2.5 px-5 text-[0.95rem]" subClassName="text-[0.7rem] font-normal text-white" />
              <DownloadLinux copy={copy} className="mn-btn mn-btn-ghost h-12 gap-2.5 px-5 text-[0.95rem]" subClassName="text-[0.7rem] font-normal text-(--mn-muted)" />
            </div>
            <p className={`${mono} mt-5 text-(--mn-dim) normal-case tracking-[0.04em]`}>
              {copy.hero.note} · <WaitlistLink copy={copy} className="underline decoration-(--mn-line) underline-offset-4 transition-colors duration-100 hover:text-(--mn-fg)" />
            </p>

          </div>

          <div className={`${wrap} relative mt-14 pb-16 sm:mt-16`}>
            <div className="mn-glow" aria-hidden="true" />
            <Window className="mn-window relative rounded-xl">
              <Shot name="inbox" copy={copy} eager sizes="(min-width: 1200px) 1088px, 94vw" />
            </Window>
          </div>
        </section>

        {/* stats, as a command line */}
        <section className={`${wrap} mt-4 sm:mt-12`}>
          <ul className="mn-term grid overflow-hidden rounded-2xl border border-(--mn-line) bg-(--mn-raised) sm:grid-cols-3">
            {copy.stats.map((s) => (
              <li key={s.value} className="flex flex-col gap-2 border-(--mn-line) px-6 py-6 not-first:border-t sm:px-8 sm:py-8 sm:not-first:border-t-0 sm:not-first:border-l">
                <span className="font-mono text-3xl font-medium tracking-tight whitespace-nowrap text-(--mn-fg) sm:text-4xl">
                  <span className="mn-prompt" aria-hidden="true">
                    ›
                  </span>
                  {s.value}
                </span>
                <span className="text-sm leading-snug text-(--mn-muted)">{s.label}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* Pro first (the owner, 2026-11-30): what only Terno does, then the free app's features */}
        <Pro copy={copy} />

        {/* features */}
        <section id="features" className={`${wrap} mt-28 scroll-mt-20 sm:mt-36`} aria-labelledby="mn-features">
          {/* the section's heading for screen readers (the cards are h3); no visible label above the grid */}
          <h2 id="mn-features" className="sr-only">
            {copy.nav.features}
          </h2>
          <div className="mn-grid grid gap-px overflow-hidden rounded-2xl border border-(--mn-line) bg-(--mn-line) md:grid-cols-2 lg:grid-cols-6">
            <Card f={f.unified} className="md:col-span-2 lg:col-span-4">
              <Section name="unified-detail" copy={copy} sizes="(min-width: 1024px) 700px, (min-width: 640px) 90vw, 470px" className="site-wide site-wide-end mt-auto" />
            </Card>
            <Card f={f.local} className="md:col-span-2 lg:col-span-2">
              <LocalMap m={f.local.map} />
            </Card>
            <Card f={f.search} className="lg:col-span-3">
              <Section name="search-detail" copy={copy} sizes={half} />
            </Card>
            <Card f={f.triage} className="lg:col-span-3">
              <Section name="filed-detail" copy={copy} sizes={half} />
            </Card>
            <Card f={f.palette} className="lg:col-span-3">
              <Section name="palette-detail" copy={copy} sizes={halfWide} className="site-wide mt-auto" />
            </Card>
            <Card f={f.snippets} className="lg:col-span-3">
              <Section name="snippets-detail" copy={copy} sizes={halfWide} className="site-wide mt-auto" />
            </Card>
            <Card f={f.agents} className="md:col-span-2 lg:col-span-6 lg:flex-row lg:items-center lg:gap-12">
              <div className="mt-auto lg:mt-0 lg:w-[56%] lg:shrink-0">
                <div className="relative">
                  <div className="mn-glow mn-glow-soft" aria-hidden="true" />
                  <AgentSession
                    copy={copy}
                    s={{ window: "mn-window relative rounded-xl", body: "bg-(--mn-raised) text-(--mn-fg)", who: `${mono} text-[0.66rem] text-(--mn-accent)`, tool: "text-(--mn-muted)", dim: "text-(--mn-dim)" }}
                  />
                </div>
                <a href={agentsPrivacyLink(copy).href} className={`mt-5 inline-flex items-center gap-0.5 text-sm ${link}`}>
                  {agentsPrivacyLink(copy).label}
                  <ChevronRight size="1.15em" />
                </a>
              </div>
            </Card>
            <Card f={f.codes} className="lg:col-span-2">
              <Section name="code-detail" copy={copy} sizes="(min-width: 1024px) 320px, (min-width: 768px) 45vw, 90vw" />
            </Card>
            <Card f={f.speed} className="lg:col-span-2" />
            <Card f={f.open} className="md:col-span-2 lg:col-span-2">
              <a href={GITHUB} className="mn-btn mn-btn-ghost mt-auto h-10 gap-2 self-start px-4 text-sm">
                <Github size="1.15em" />
                {f.open.cta}
                <ChevronRight size="1.15em" className="text-(--mn-dim)" />
              </a>
            </Card>
            <Card f={f.themes} className="md:col-span-2 lg:col-span-6">
              {/* the six designs, named, above the palettes: one row on wide screens, three by two, then two by three on a phone */}
              <ul className="grid grid-cols-2 gap-x-3 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
                {DESIGN_SHOTS.map(([design, s]) => (
                  <li key={s}>
                    <figure>
                      <div className="mn-thumb relative overflow-hidden rounded-lg border border-(--mn-line)">
                        <Shot name={s} copy={copy} sizes="(min-width: 1024px) 170px, (min-width: 640px) 30vw, 45vw" />
                      </div>
                      <figcaption className="mt-2.5 font-mono text-[0.75rem] text-(--mn-muted)">{copy.designs[design]}</figcaption>
                    </figure>
                  </li>
                ))}
              </ul>
              <div className="-mt-5 grid grid-cols-3 gap-3 sm:grid-cols-5">
                {(["palette-dracula", "palette-nord", "palette-gruvbox", "palette-solarized", "palette-catppuccin"] as const).map((s) => (
                  <div key={s} className="mn-thumb relative overflow-hidden rounded-md border border-(--mn-line)">
                    <Shot name={s} copy={copy} sizes="(min-width: 1024px) 200px, 30vw" />
                  </div>
                ))}
              </div>
            </Card>
          </div>
        </section>

        {/* keyboard: the cheat sheet */}
        <section className={`${wrap} mt-28 sm:mt-36`} aria-labelledby="mn-keyboard">
          <div className="grid items-center gap-12 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div>
              <h2 id="mn-keyboard" className="mt-4 text-3xl font-semibold tracking-[-0.03em] text-balance sm:text-5xl">
                {f.keyboard.title}
              </h2>
              <p className="mt-5 max-w-md text-lg leading-relaxed text-pretty text-(--mn-muted)">{f.keyboard.body}</p>
              <dl className="mn-sheet mt-10 grid gap-px overflow-hidden rounded-xl border border-(--mn-line) bg-(--mn-line) sm:grid-cols-2">
                {copy.keys.map((k) => (
                  <div key={k.label} className="flex items-center justify-between gap-4 bg-(--mn-bg) px-4 py-3">
                    <dt className="text-sm text-(--mn-muted)">{k.label}</dt>
                    <dd className="flex shrink-0 gap-1.5">
                      {k.keys.map((key) => (
                        <Cap key={key} k={key} />
                      ))}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="relative hidden sm:block">
              <div className="mn-glow mn-glow-soft" aria-hidden="true" />
              <Section name="shortcuts-detail" copy={copy} sizes="(min-width: 1024px) 640px, 55vw" className="shadow-2xl" />
            </div>
          </div>
        </section>

        <Pricing copy={copy} />

        {/* closing and the waitlist */}
        <section className={`${wrap} mt-28 sm:mt-36`} aria-labelledby="mn-closing">
          <div className="mn-closing relative overflow-hidden rounded-3xl border border-(--mn-line) px-6 py-16 text-center sm:px-12 sm:py-24">
            <div className="flex justify-center gap-2.5" aria-hidden="true">
              <Cap k="⌘" big />
              <Cap k="N" big />
            </div>
            <h2 id="mn-closing" className="mx-auto mt-10 max-w-2xl text-4xl font-semibold tracking-[-0.035em] text-balance sm:text-6xl">
              {copy.closing.title}
            </h2>
            <p className="mx-auto mt-5 max-w-lg text-lg text-pretty text-(--mn-muted)">{copy.closing.body}</p>
            <div className="mt-9 flex flex-col items-center justify-center gap-3 sm:flex-row">
              <DownloadMac copy={copy} className="mn-btn mn-btn-primary h-12 gap-2.5 px-5 text-[0.95rem]" subClassName="text-[0.7rem] font-normal text-white" />
              <DownloadLinux copy={copy} className="mn-btn mn-btn-ghost h-12 gap-2.5 px-5 text-[0.95rem]" subClassName="text-[0.7rem] font-normal text-(--mn-muted)" />
            </div>
          </div>
        </section>

        <section id="waitlist" className={`${wrap} mt-6 scroll-mt-20`} aria-labelledby="mn-waitlist">
          <div className="grid gap-10 rounded-3xl border border-(--mn-line) bg-(--mn-raised) px-6 py-10 sm:px-12 sm:py-14 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
            <div>
              <h2 id="mn-waitlist" className="text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
                {copy.waitlist.title}
              </h2>
              <p className="mt-3 leading-relaxed text-pretty text-(--mn-muted)">{copy.waitlist.body}</p>
            </div>
            <Waitlist
              copy={copy}
              c={{
                form: "grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end",
                label: `${mono} text-[0.68rem] text-(--mn-muted)`,
                input: "mn-field h-11 rounded-lg px-3.5 text-base",
                button: "mn-btn mn-btn-primary h-11 justify-self-start px-5 text-[0.9rem]",
                note: "text-sm text-(--mn-dim) sm:col-span-2",
                status: "text-sm sm:col-span-2",
              }}
            />
          </div>
        </section>
      </main>

      <footer className={`${wrap} mt-24 border-t border-(--mn-line) py-10 pb-28`}>
        <div className="flex flex-col gap-8 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-3">
            <Logo size={22} />
            <span className="font-semibold tracking-tight">Terno</span>
            <span className="text-sm text-(--mn-dim)">{copy.footer.tagline}</span>
          </div>
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3 font-mono text-[0.78rem]">
            <a href={privacy} className={link}>
              {copy.footer.privacy}
            </a>
            <a href={pathIn(copy.lang, "terms")} className={link}>
              {copy.footer.terms}
            </a>
            <a href={GITHUB} className={link}>
              {copy.footer.source}
            </a>
            <a href={LICENSE_URL} className={link}>
              {copy.footer.license}
            </a>
            <a href={copy.nav.languageHref} className={link} lang={copy.lang === "en" ? "es" : "en"}>
              {copy.nav.language}
            </a>
            <span className="text-(--mn-dim)">{copy.footer.copyright}</span>
          </div>
        </div>
      </footer>
    </div>
  );
};
