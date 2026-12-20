import type { ComponentType } from "react";
import type { SiteCopy } from "../copy";
import { WINDOWS_STORE } from "../windows";
import { DOWNLOAD_ANCHOR, linuxHref, MacChooser, windowsHref } from "./download";
import { Archive, Bot, CheckCheck, Download, Focus, HardDrive, Inbox, Keyboard, Laptop, Mails, MessageSquareText, Palette, PenLine, Repeat, Search, Sun, Tags, Users } from "./icons";
import { Rich } from "./rich";

/**
 * The pricing section (the owner, 2026-11-30): what each plan lists, in what order and with which icon, shared by
 * the designs that show it. The words are the copy's; a point missing here or there fails the type check.
 */

type Icon = ComponentType<{ size?: number | string; className?: string; "aria-hidden"?: boolean }>;
type FreePoint = keyof SiteCopy["pricing"]["free"]["points"];
type ProPoint = keyof SiteCopy["pricing"]["pro"]["points"];

/** what the page shows, in its order (the twelfth round): the lists match the parts above them */
export const FREE_POINTS = [
  ["accounts", Mails],
  ["search", Search],
  ["local", HardDrive],
  ["archive", Archive],
  ["looks", Palette],
  ["organize", Tags],
  ["shortcuts", Keyboard],
  ["agents", Bot],
] as const satisfies readonly (readonly [FreePoint, Icon])[];

export const PRO_POINTS = [
  ["everything", CheckCheck],
  ["devices", Laptop],
  ["whatMatters", Focus],
  ["replies", PenLine],
  ["followups", Repeat],
  ["people", Users],
  ["ask", MessageSquareText],
] as const satisfies readonly (readonly [ProPoint, Icon])[];

// every point the copy has is listed (and nothing twice), so a new one can't be left off the page
type Missing<All, Listed> = Exclude<All, Listed>;
const _free: Missing<FreePoint, (typeof FREE_POINTS)[number][0]> extends never ? true : never = true;
const _pro: Missing<ProPoint, (typeof PRO_POINTS)[number][0]> extends never ? true : never = true;
void _free;
void _pro;

/** Each design's buttons for the plans: Free's is the quiet one, Pro's the primary (the owner: Pro's one accent is its blue). */
export interface PlanButtons {
  free: string;
  pro: string;
}

/** the price, its terms beside it; under it on the narrowest phones, where Pro's two together are wider than the card */
const PRICE_ROW = "flex items-center gap-3 px-5 pt-7 max-[360px]:flex-col max-[360px]:items-start max-[360px]:gap-2";

/**
 * The two plans side by side (the owner, 2026-11-30), as Midnight lays them out, for the designs that share it (plan
 * 341): each plan an outer card holding two inner panels, who it's for on top and what's in it below, the price and one
 * full-width button between them; Free's mark a quiet tile, Pro's the app's Sun of “What matters” on blue, and Pro's one
 * accent (hairline, wash, the yearly chip, its first check) the button's blue. Geometry is `site-plan*` in styles.css;
 * colors are the design's `--plan-*` tokens. Both buttons download (the twelfth round): the Mac's by default, the
 * visitor's computer once client.ts knows it, the other just below (`GetButton`); Pro is bought in the app, which the line
 * under its button says, with how it's cancelled, and the guarantee on a line of its own.
 */
export function PricingPlans({ copy, buttons }: { copy: SiteCopy; buttons: PlanButtons }) {
  const p = copy.pricing;
  const button = "site-plan-button h-12 justify-center gap-2 rounded-full text-[0.95rem]";
  return (
    // side by side, the two cards share their rows (subgrid), so each one's button and the lines under it start level
    // whatever their words' lengths (the thirteenth round, Codex review)
    <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2 md:gap-y-0">
      <article className="site-plan flex flex-col rounded-[1.75rem] p-2 md:row-span-6 md:grid md:grid-rows-subgrid" aria-labelledby="plan-free" data-testid="plan-free">
        <div className="site-plan-panel rounded-[1.375rem] p-6">
          <span className="site-plan-mark" aria-hidden="true">
            <Inbox size={18} />
          </span>
          <h3 id="plan-free" className="site-plan-name mt-4 text-2xl font-semibold tracking-tight">
            {p.free.name}
          </h3>
          <p className="site-plan-muted mt-1.5 leading-relaxed text-pretty">{p.free.blurb}</p>
        </div>
        <div className={PRICE_ROW}>
          <span className="site-plan-name text-5xl font-semibold tracking-[-0.04em]" data-testid="plan-price">
            {p.free.price}
          </span>
          <span className="flex flex-col text-[0.8rem] leading-snug">
            <span className="site-plan-muted">{p.free.per}</span>
            <span className="site-plan-dim">{p.free.note}</span>
          </span>
        </div>
        <GetButton copy={copy} className={`${button} ${buttons.free}`} label={p.free.cta} />
        {/* the thirteenth round: two lines under it, as Pro's terms and guarantee are under its own, so the cards line up */}
        <p className="site-plan-dim mx-3 mt-3 text-center text-[0.8rem] leading-snug text-pretty" data-testid="free-terms">
          {p.free.terms}
          <br />
          <span className="whitespace-nowrap">{p.free.use}</span>
        </p>
        <div className="site-plan-panel mt-6 flex-1 rounded-[1.375rem] p-6">
          <ul role="list" className="site-plan-muted grid gap-3.5 text-[0.95rem] leading-snug">
            {FREE_POINTS.map(([id, Icon]) => (
              <li key={id} className="flex items-start gap-3">
                <Icon size="1.15em" className="site-plan-icon mt-0.5 shrink-0" />
                <span>{p.free.points[id]}</span>
              </li>
            ))}
          </ul>
        </div>
      </article>

      <article className="site-plan site-plan-pro flex flex-col rounded-[1.75rem] p-2 md:row-span-6 md:grid md:grid-rows-subgrid" aria-labelledby="plan-pro" data-testid="plan-pro">
        <div className="site-plan-panel relative rounded-[1.375rem] p-6">
          {/* the app's own mark for “What matters”, what Pro is for (not the sparkles every AI product wears) */}
          <span className="site-plan-mark site-plan-mark-pro" aria-hidden="true">
            <Sun size={18} />
          </span>
          <span className="site-plan-chip absolute top-6 right-6 rounded-full px-3 py-1 text-[0.78rem] font-medium" data-testid="plan-save">
            {p.pro.save}
          </span>
          <h3 id="plan-pro" className="site-plan-name mt-4 text-2xl font-semibold tracking-tight">
            {p.pro.name}
          </h3>
          <p className="site-plan-muted mt-1.5 leading-relaxed text-pretty">{p.pro.blurb}</p>
        </div>
        <div className={PRICE_ROW}>
          <span className="site-plan-name text-5xl font-semibold tracking-[-0.04em]" data-testid="plan-price">
            {p.pro.price}
          </span>
          <span className="flex flex-col text-[0.8rem] leading-snug">
            <span className="site-plan-muted" data-testid="plan-per">
              {p.pro.per}
            </span>
            <span className="site-plan-dim text-balance" data-testid="plan-yearly">
              {p.pro.yearly}
            </span>
          </span>
        </div>
        <GetButton copy={copy} className={`${button} ${buttons.pro}`} label={p.pro.cta} />
        <p className="site-plan-dim mx-3 mt-3 text-center text-[0.8rem] leading-snug text-pretty" data-testid="pro-terms">
          {p.pro.terms}
          <br />
          <span className="whitespace-nowrap" data-testid="pro-guarantee">
            <Rich text={p.pro.guarantee} />
          </span>
        </p>
        <div className="site-plan-panel mt-6 flex-1 rounded-[1.375rem] p-6">
          <ul role="list" className="site-plan-muted grid gap-3.5 text-[0.95rem] leading-snug">
            {PRO_POINTS.map(([id, Icon]) => (
              <li key={id} className="flex items-start gap-3">
                <Icon size="1.15em" className={`mt-0.5 shrink-0 ${id === "everything" ? "site-plan-accent" : "site-plan-icon"}`} />
                <span className={id === "everything" ? "site-plan-name" : undefined}>
                  <Rich text={p.pro.points[id]} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      </article>
      {/* the one quiet line for own keys (plan 341): under Pro, never a Free point */}
      <p className="site-plan-foot md:col-span-2 mx-auto mt-3 max-w-2xl text-center text-sm leading-relaxed text-pretty" data-testid="plan-own-key">
        {p.ownKey}
      </p>
    </div>
  );
}

/**
 * A plan's button and, just below it, the other computer's (the twelfth round): the page says Mac and Linux, so with no
 * script the button is the Mac's choice of downloads (plan 359: Apple chip or Intel), Linux's link under it; client.ts
 * shows a link in its place on Linux (the packages, the Mac's choice then under it) and, on a phone, one that leads to the
 * closing's downloads, whose first action is the link to copy (no .dmg a phone can't open). Plan 367: once Windows ships
 * (`WINDOWS_STORE`), Windows' link too, shown on Windows; the line under the button then names the other two computers
 * and leads to the downloads, where each has its own button.
 */
const otherLink = "site-plan-dim underline decoration-current/30 underline-offset-[0.2em] transition-colors duration-100 hover:decoration-current";

function GetButton({ copy, className, label }: { copy: SiteCopy; className: string; label: string }) {
  const p = copy.pricing.pro;
  // its place in the card: the chooser holds it and its button fills it, as the link does
  const place = "mx-3 mt-6";
  return (
    <>
      <MacChooser copy={copy} className={place} summaryClassName={className} block get testId="plan-mac-menu">
        <Download size="1.15em" />
        {label}
      </MacChooser>
      <a href={linuxHref(copy)} className={`${place} ${className}`} data-get="primary" data-linux={linuxHref(copy)} hidden>
        <Download size="1.15em" />
        {label}
      </a>
      {WINDOWS_STORE && (
        <a href={windowsHref(copy)} className={`${place} ${className}`} data-get="windows" hidden>
          <Download size="1.15em" />
          {label}
        </a>
      )}
      <p className="mx-3 mt-2 text-center text-[0.8rem] leading-snug">
        {WINDOWS_STORE ? (
          <a href={`#${DOWNLOAD_ANCHOR}`} className={otherLink} data-get="other" data-others data-windows-label={p.alsoOthers.windows} data-linux-label={p.alsoOthers.linux}>
            {p.alsoOthers.mac}
          </a>
        ) : (
          <a href={linuxHref(copy)} className={otherLink} data-get="other" data-mac={`#${DOWNLOAD_ANCHOR}`} data-linux={linuxHref(copy)} data-mac-label={p.alsoMac} data-linux-label={p.alsoLinux}>
            {p.alsoLinux}
          </a>
        )}
      </p>
    </>
  );
}
