import { cn } from "@terno/ui/lib/utils";
import { Copy } from "@terno/ui/icons";
import type { ThreadSummary } from "@terno/core";
import { t } from "@terno/i18n";
import { codeKey, copyCode, useCodeState, useThreadCode } from "~/lib/codes";
import "./code-chip.css";

const CHIP = "code-chip -my-0.5 inline-flex h-5 shrink-0 cursor-pointer items-center gap-1 rounded-full border border-border pr-1.5 pl-2 text-xs font-medium tracking-wide text-foreground tabular";

/**
 * A row's verification code, one click from the clipboard (plan 72). A pointer target, not a control: a row is an
 * option of the list, which can't hold a button. Keyboards and screen readers get the code in the row's name and
 * copy it from the thread menu. Pressing it neither opens the thread nor starts a drag (`data-row-control`); copying marks it read.
 */
export function CodeChip({ threadId, code, className }: { threadId: number; code: string; className?: string }) {
  const key = codeKey(threadId, code);
  const { copied, used } = useCodeState(key);
  return (
    <span
      aria-hidden
      data-testid="row-code"
      data-row-control
      data-copied={copied || undefined}
      data-used={used || undefined}
      onMouseDown={(e) => {
        // no row press, no focus move
        e.stopPropagation();
        e.preventDefault();
      }}
      onClick={(e) => {
        e.stopPropagation();
        void copyCode(threadId, code);
      }}
      data-code={code}
      className={cn(CHIP, className)}
    >
      {/* outlined underneath; the accent above it, which shrinks away into the icon once copied (code-chip.css) */}
      <Label code={code} />
      <span aria-hidden className="code-chip-fill">
        <Label code={code} />
      </span>
    </span>
  );
}

/**
 * The same code in the conversation's header (plan 590): a real button there, and always the outline, never the accent,
 * which is for finding it among rows. One copied state with the row's: a copy in either place shows its check in both.
 */
export function CodeButton({ thread }: { thread: ThreadSummary }) {
  const code = useThreadCode(thread);
  const { copied } = useCodeState(codeKey(thread.id, code ?? ""));
  if (!code) return null;
  return (
    <button
      type="button"
      data-testid="reader-code"
      data-copied={copied || undefined}
      aria-label={t(copied ? "codes.copied" : "codes.copy", { code })}
      onClick={() => void copyCode(thread.id, code)}
      className={cn(CHIP, "outline-none focus-visible:ring-2 focus-visible:ring-ring")}
    >
      <Label code={code} />
    </button>
  );
}

function Label({ code }: { code: string }) {
  return (
    <>
      <span data-code-digits>{code}</span>
      {/* the copy icon makes way and the check draws itself in */}
      <span className="relative size-3 shrink-0">
        <Copy className="code-chip-copy size-3" />
        <svg aria-hidden viewBox="0 0 24 24" fill="none" strokeLinecap="round" strokeLinejoin="round" className="icon code-chip-check size-3">
          {/* Hugeicons Tick02, inlined: the draw-in needs pathLength on the path; `icon` + its stroke give it the shared line */}
          <path d="M5 14L8.5 17.5L19 6.5" stroke="currentColor" pathLength={1} />
        </svg>
      </span>
    </>
  );
}
