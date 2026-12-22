import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { Forward, Reply, ReplyAll } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import type { ReactNode } from "react";

/**
 * The card a draft is written in: a conversation's, and a new message's (plan 130). Its edge is the border token; in
 * dark a device pixel of it vanished against the pane (plan 158), so there it's a whole point.
 */
/** Plan 160: a composer's card: its ring a whole pixel in both modes, ring and dividers in draft-edge (a half-pixel hairline left the white form on the white reader) */
export const DRAFT_SURFACE = "rounded-xl bg-(--draft-bg) [box-shadow:0_0_0_1px_var(--draft-ring),var(--draft-shadow)] [--hairline-color:var(--draft-ring)]";
/** …short of the composer, a full line around it in every style */
export const REPLY_BAR_EDGE = "not-data-[state=open]:[box-shadow:0_0_0_1px_var(--border),var(--draft-shadow)]";

const ghost = "text-foreground-soft hover:text-foreground [&_svg]:text-muted-foreground hover:[&_svg]:text-foreground";
/** plan 539: the account it answers from and its key, where the pointer or the keyboard is: the composer's From says it once open */
// the whole bar's: Reply all and Forward are replies from the same account
const reveal = "opacity-0 transition-opacity duration-fast group-hover/rb:opacity-100 group-has-[:focus-visible]/rb:opacity-100 pointer-coarse:opacity-100";

/** The bar at the conversation's end: Reply to *name*, Reply all where it reaches someone more, Forward, and `children` (AI's). Plan 500: setup's picture of the app draws it too. */
export function ReplyBar({ replyTo, title, from, keyShown, onReply, onReplyAll, onForward, children }: {
  replyTo: string;
  title?: string;
  /** the account it answers from in words, only when there's a choice */
  from: string | null;
  /** plan 161, pass 2: while a reply is ready, R uses it, and the card says so: one R on screen */
  keyShown: boolean;
  onReply: () => void;
  onReplyAll: (() => void) | null;
  onForward: () => void;
  children?: ReactNode;
}) {
  return (
    <div className="group/rb flex h-10 items-center gap-0.5 pr-1.5" data-testid="reply-bar">
      {/* its words on the messages' name column, the reply glyph in the avatars' (initials read as a person) */}
      <button type="button" onClick={onReply} title={title} data-testid="quick-reply" className="group/qr flex h-full min-w-0 flex-1 items-center gap-[7px] rounded-xl pl-[7px] text-left text-sm text-foreground-soft outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <span aria-hidden className="flex size-6 shrink-0 items-center justify-center text-muted-foreground group-hover/qr:text-foreground"><Reply className="size-4" /></span>
        <span className="truncate">{replyTo ? t("compose.bar.reply", { name: replyTo }) : t("actions.reply")}</span>
        {from && <span data-testid="quick-reply-from" className={cn("shrink-[3] truncate text-muted-foreground", reveal)}>{t("compose.fromLabel", { name: from })}</span>}
        {keyShown && <span aria-hidden data-testid="quick-reply-key" className={cn("inline-flex @max-[560px]:hidden", reveal)}><Shortcut keys="r" /></span>}
      </button>
      {onReplyAll && (
        <Button variant="ghost" size="sm" className={ghost} onClick={onReplyAll} data-testid="quick-reply-all">
          <ReplyAll /> {t("compose.bar.replyAll")}
        </Button>
      )}
      <Button variant="ghost" size="sm" className={ghost} onClick={onForward} data-testid="quick-forward">
        <Forward /> {t("compose.bar.forward")}
      </Button>
      {children}
    </div>
  );
}
