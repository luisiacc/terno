import type { SiteCopy } from "../copy";
import { ClaudeMark, GeminiMark, OpenAIMark } from "./agent-marks";
import { Laptop, ShieldCheck } from "./icons";
import { Logo } from "./logo";

/**
 * The AI tools' part on the home page, drawn (plan 378, the owner's pick of five): what you get rather than the wiring. A
 * question asked in an AI app on your computer, Terno's search tool called at Read only, and the answer from your mail,
 * the showcase's people and accounts as the page's pictures show them. Claude first; with client.ts, ChatGPT and then
 * Gemini take its place every few seconds (`data-ask` on the wrapper, styles.css fades them), only while it's on screen,
 * and never when the reader asks for less motion. The foot's marks are buttons (client.ts enables them): one shows its
 * app's example and stops the cycle (WCAG 2.2.2). Without the script it's Claude's, whole. The window is one picture to
 * assistive technology (`role="img"`, one sentence for all three), so nothing changing inside it is announced; the three
 * conversations follow it as text only they read, still. In the
 * design's own ink, lines and paper (`--l-*`, which Letter and Lumen both define); no inline style (the CSP refuses it).
 */

type AskApp = keyof SiteCopy["calm"]["agentsAsk"]["chats"];

/** the apps, in the order shown, each with its conversation in `agentsAsk.chats` (keyed, so a language can't reorder them) */
export const ASK_APPS = [
  { id: "claude", name: "Claude", Mark: ClaudeMark },
  { id: "chatgpt", name: "ChatGPT", Mark: OpenAIMark },
  { id: "gemini", name: "Gemini", Mark: GeminiMark },
] as const satisfies readonly { id: AskApp; name: string; Mark: unknown }[];

/** Terno's search tool, by its MCP name (packages/mcp) */
const TOOL = "search_emails";

/** the showcase's accounts in the app's account colours (rose, emerald, amber, cyan), as agents-art.tsx draws them */
const ACCOUNT_DOT: Record<string, string> = {
  Personal: "bg-[#c2525f]",
  Northwind: "bg-[#4f8a5b]",
  Studio: "bg-[#c9822f]",
  Outlook: "bg-[#3b8b9a]",
};

export function AgentsAsk({ copy, className = "" }: { copy: SiteCopy; className?: string }) {
  const a = copy.calm.agentsAsk;
  return (
    <div data-ask="0" data-illustration="agents-ask" data-testid="agents-ask" className={`ask @container select-none ${className}`}>
      <figure role="img" aria-label={a.label} className="ask-window">
        <div className="ask-bar">
          <span className="ask-dots">
            <i />
            <i />
            <i />
          </span>
          <span className="ask-stack">
            {ASK_APPS.map(({ id, name, Mark }, i) => (
              <span key={id} className="ask-app ask-step" data-ask-i={i}>
                <Mark size={14} />
                {name}
              </span>
            ))}
          </span>
        </div>
        <div className="ask-stack ask-body">
          {ASK_APPS.map(({ id }, i) => {
            const chat = a.chats[id];
            return (
              <div key={id} className="ask-chat" data-ask-i={i}>
                <p className="ask-q ask-step ask-d1">
                  <span className="ask-prompt">›</span>
                  {chat.question}
                </p>
                <p className="ask-call ask-step ask-d2">
                  <span className="ask-chip">
                    <Logo size={18} />
                    Terno · {TOOL}
                  </span>
                  <span className="ask-read">
                    <ShieldCheck size="1.1em" className="text-[#2f8a57]" />
                    {copy.calm.agentsArt.read}
                  </span>
                </p>
                <div className="ask-answer ask-step ask-d3">
                  {chat.lines.map((line) => (
                    <p key={line.who}>
                      <strong>{line.who}</strong> {line.text}
                      {/* the account the line came from, in its own colour */}
                      <span className="ask-acct">
                        <i className={ACCOUNT_DOT[line.from]} />
                        {line.from}
                      </span>
                    </p>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </figure>
      {/* the three conversations as text, for assistive technology: whole and still, never announced as the picture moves */}
      <ul className="sr-only">
        {ASK_APPS.map(({ id, name }) => (
          <li key={id}>
            {name}: {a.chats[id].question} {a.chats[id].lines.map((line) => `${line.who} ${line.text} (${line.from})`).join(" ")}
          </li>
        ))}
      </ul>
      <div className="ask-foot">
        <span className="ask-where">
          <Laptop size="1.15em" />
          {a.foot}
        </span>
        <span className="ask-tiles" role="group" aria-label={a.pick}>
          {ASK_APPS.map(({ id, name, Mark }, i) => (
            // disabled until client.ts takes them up: without it they'd be buttons that do nothing
            <button key={id} type="button" className="ask-tile" data-ask-i={i} data-ask-pick={i} aria-label={name} aria-pressed={i === 0} disabled>
              <Mark size={12} />
            </button>
          ))}
        </span>
      </div>
    </div>
  );
}
