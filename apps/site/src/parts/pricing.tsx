import type { ComponentType } from "react";
import type { SiteCopy } from "../copy";
import { DOWNLOAD_ANCHOR } from "./download";
import { Archive, Bot, CheckCheck, Command, Download, Focus, HardDrive, Inbox, Keyboard, Mails, MessageSquareText, Newspaper, NotepadText, PenLine, Repeat, Search, Sun, Tags, Users } from "./icons";
import { Rich } from "./rich";

/**
 * The pricing section (the owner, 2026-11-30): what each plan lists, in what order and with which icon, shared by
 * the designs that show it. The words are the copy's; a point missing here or there fails the type check.
 */

type Icon = ComponentType<{ size?: number | string; className?: string; "aria-hidden"?: boolean }>;
type FreePoint = keyof SiteCopy["pricing"]["free"]["points"];
type ProPoint = keyof SiteCopy["pricing"]["pro"]["points"];

export const FREE_POINTS = [
  ["accounts", Mails],
  ["search", Search],
  ["local", HardDrive],
  ["archive", Archive],
  ["organize", Tags],
  ["snippets", NotepadText],
  ["palette", Command],
  ["keyboard", Keyboard],
  ["agents", Bot],
] as const satisfies readonly (readonly [FreePoint, Icon])[];

export const PRO_POINTS = [
  ["everything", CheckCheck],
  ["whatMatters", Focus],
  ["replies", PenLine],
  ["ask", MessageSquareText],
  ["followups", Repeat],
  ["people", Users],
  ["digest", Newspaper],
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

/**
 * The two plans side by side (the owner, 2026-11-30), as Midnight lays them out, for the designs that share it (plan
 * 341): each plan an outer card holding two inner panels, who it's for on top and what's in it below, the price and one
 * full-width button between them; Free's mark a quiet tile, Pro's the app's Sun of “What matters” on blue, and Pro's one
 * accent (hairline, wash, the yearly chip, its first check) the button's blue. Geometry is `site-plan*` in styles.css;
 * colors are the design's `--plan-*` tokens. Both buttons lead to the download (`to`: the page's downloads nearest below,
 * the calm page's closing ones, plan 341; the hero's by default): Pro is bought in the app, which the line under its
 * button says, with how it's cancelled and refunded.
 */
export function PricingPlans({ copy, buttons, to = DOWNLOAD_ANCHOR }: { copy: SiteCopy; buttons: PlanButtons; to?: string }) {
  const p = copy.pricing;
  const button = "site-plan-button mx-3 mt-6 h-12 justify-center gap-2 rounded-full text-[0.95rem]";
  return (
    <div className="mx-auto grid max-w-4xl gap-5 md:grid-cols-2">
      <article className="site-plan flex flex-col rounded-[1.75rem] p-2" aria-labelledby="plan-free" data-testid="plan-free">
        <div className="site-plan-panel rounded-[1.375rem] p-6">
          <span className="site-plan-mark" aria-hidden="true">
            <Inbox size={18} />
          </span>
          <h3 id="plan-free" className="site-plan-name mt-4 text-2xl font-semibold tracking-tight">
            {p.free.name}
          </h3>
          <p className="site-plan-muted mt-1.5 leading-relaxed text-pretty">{p.free.blurb}</p>
        </div>
        <div className="flex items-center gap-3 px-5 pt-7">
          <span className="site-plan-name text-5xl font-semibold tracking-[-0.04em]" data-testid="plan-price">
            {p.free.price}
          </span>
          <span className="flex flex-col text-[0.8rem] leading-snug">
            <span className="site-plan-muted">{p.free.per}</span>
            <span className="site-plan-dim">{p.free.note}</span>
          </span>
        </div>
        <a href={`#${to}`} className={`${button} ${buttons.free}`}>
          <Download size="1.15em" />
          {p.free.cta}
        </a>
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

      <article className="site-plan site-plan-pro flex flex-col rounded-[1.75rem] p-2" aria-labelledby="plan-pro" data-testid="plan-pro">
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
        <div className="flex items-center gap-3 px-5 pt-7">
          <span className="site-plan-name text-5xl font-semibold tracking-[-0.04em]" data-testid="plan-price">
            {p.pro.price}
          </span>
          <span className="flex flex-col text-[0.8rem] leading-snug">
            <span className="site-plan-muted" data-testid="plan-per">
              {p.pro.per}
            </span>
            <span className="site-plan-dim" data-testid="plan-yearly">
              {p.pro.yearly}
            </span>
          </span>
        </div>
        <a href={`#${to}`} className={`${button} ${buttons.pro}`}>
          <Download size="1.15em" />
          {p.pro.cta}
        </a>
        <p className="site-plan-dim mx-3 mt-3 text-center text-[0.8rem] leading-snug text-pretty" data-testid="pro-guarantee">
          <Rich text={p.pro.terms} />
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
