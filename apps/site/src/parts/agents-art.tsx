import type { ReactNode } from "react";
import type { SiteCopy } from "../copy";
import { ClaudeMark, OpenAIMark } from "./agent-marks";
import { Laptop, ShieldCheck } from "./icons";
import { Logo } from "./logo";

/**
 * The AI tools' connector, drawn rather than captured (plan 341, the owner's follow-up to the thirteenth round: "a custom
 * ui instead of a picture of the app … maybe also with icons"): the tools Terno sets up in one click on the left, each with
 * its own mark; Terno on this computer in the middle, with what agents may do (Read only by default, more if you allow
 * it); the accounts it reaches on the right (the showcase's, in their colours, as the pictures show them); and when: only
 * while Terno is running. Only what the app does: agents are on at Read only and reach every account (Spam and Trash only
 * when asked, so nothing here says "all your mail"). One picture to assistive technology (`role="img"`, its whole sentence
 * as the label); no motion. In the design's own ink, lines and paper (`--l-*`, which Letter and Lumen both define). Side by
 * side when the drawing itself has the room (a container query: Letter's column), stacked otherwise (a phone, Lumen's
 * half). `bare`: inside a frame of the design's own (Lumen's stage), no panel of its own.
 */

const TOOLS = [
  { name: "Claude Code", Mark: ClaudeMark },
  { name: "Codex", Mark: OpenAIMark },
  { name: "Claude Desktop", Mark: ClaudeMark },
] as const;

/** the showcase's accounts, in the app's account colours (rose, emerald, amber, cyan), as the page's pictures show them */
const ACCOUNTS = [
  { name: "Personal", dot: "bg-[#c2525f]" },
  { name: "Northwind", dot: "bg-[#4f8a5b]" },
  { name: "Studio", dot: "bg-[#c9822f]" },
  { name: "Outlook", dot: "bg-[#3b8b9a]" },
] as const;

const card = "rounded-xl border border-(--l-line) bg-(--l-bg) shadow-[0_1px_2px_rgb(17_18_20/0.04)]";

/** the hairline between two of its parts: across when side by side, down when stacked */
function Wire({ label }: { label?: string }) {
  return (
    <div className="flex items-center justify-center py-1 @min-[34rem]:px-0.5 @min-[34rem]:py-0" aria-hidden="true">
      <div className="relative flex h-8 w-px items-center justify-center bg-(--l-line) @min-[34rem]:h-px @min-[34rem]:w-9">
        {label && <span className="absolute rounded-full border border-(--l-line) bg-(--l-bg) px-1.5 py-px text-[10px] font-medium tracking-wide text-(--l-muted)">{label}</span>}
      </div>
    </div>
  );
}

function Row({ children }: { children: ReactNode }) {
  return <li className="flex items-center gap-2.5 py-1.5 text-[13.5px] leading-tight whitespace-nowrap">{children}</li>;
}

export function AgentsArt({ copy, className = "", bare }: { copy: SiteCopy; className?: string; bare?: boolean }) {
  const a = copy.calm.agentsArt;
  return (
    // on a soft panel the size of a picture, as its neighbours are framed (the paper a shade toward the lines)
    <figure
      role="img"
      aria-label={a.label}
      data-illustration="agents"
      data-testid="agents-art"
      className={`@container select-none ${bare ? "" : "rounded-2xl bg-[color-mix(in_srgb,var(--l-line)_40%,var(--l-bg))] px-5 py-7 sm:px-6 sm:py-10"} ${className}`}
    >
      <div className="grid grid-cols-1 items-center @min-[34rem]:grid-cols-[auto_auto_auto_auto_auto] @min-[34rem]:justify-center">
        {/* the tools */}
        <ul className={`${card} px-4 py-2.5`}>
          {TOOLS.map(({ name, Mark }) => (
            <Row key={name}>
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border border-(--l-line)">
                <Mark size={14} />
              </span>
              <span className="font-medium">{name}</span>
            </Row>
          ))}
        </ul>
        <Wire label="MCP" />
        {/* Terno, on this computer, with what agents may do */}
        <div className={`${card} flex flex-col items-center px-5 py-4 text-center`}>
          <Logo size={40} />
          <span className="mt-2 text-[15px] font-semibold tracking-[-0.01em]">Terno</span>
          <span className="mt-0.5 flex items-center gap-1 text-[12px] whitespace-nowrap text-(--l-muted)">
            <Laptop size="1.15em" />
            {a.computer}
          </span>
          <span className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-(--l-line) px-2.5 py-1 text-[12px] font-medium whitespace-nowrap">
            <ShieldCheck size="1.15em" className="text-[#2f8a57]" />
            {a.read}
          </span>
          <span className="mt-1 text-[11.5px] whitespace-nowrap text-(--l-muted)">{a.more}</span>
        </div>
        <Wire />
        {/* the accounts it reaches */}
        <div className={`${card} px-4 py-2.5`}>
          <p className="pt-1 pb-0.5 text-[11.5px] text-(--l-muted)">{a.accounts}</p>
          <ul>
            {ACCOUNTS.map(({ name, dot }) => (
              <Row key={name}>
                <span className={`size-2 shrink-0 rotate-45 rounded-[1.5px] ${dot}`} />
                <span>{name}</span>
              </Row>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-5 text-center text-[12.5px] text-(--l-muted)">{a.running}</p>
    </figure>
  );
}
