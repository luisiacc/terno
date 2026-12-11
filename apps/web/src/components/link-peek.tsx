import { t } from "@terno/i18n";
import { cn } from "@terno/ui/lib/utils";
import { useEffect, useSyncExternalStore } from "react";
import type { LinkPeekState } from "~/lib/link-peek";
import { bottomInset, usePinnedInset } from "~/lib/pinned-draft-state";
import { useSnack } from "~/lib/snack";
import { useMailReaderView } from "./mail-reader-view";

const NONE: LinkPeekState = { shown: null, last: null };
const nothing = () => () => {};

/**
 * Plan 395: where the hovered or focused link in a mail goes, as a quiet line at its view's foot (a status line): the host
 * in the ink, the rest muted and cut, and the site the link's words name when they name another. Over the view, never in
 * its flow (nothing moves); its text on the column's line (`column`, the surface's own); above a snack or a pinned draft,
 * in every view (the reader, a held message, the full message). Hidden from screen readers: the link itself carries it as
 * its description.
 */
export function LinkPeekLine({ column }: { column: string }) {
  const peek = useMailReaderView()?.peek;
  const bottom = bottomInset(useSnack((s) => s.inset), usePinnedInset());
  const { shown, last } = useSyncExternalStore(peek?.subscribe ?? nothing, peek?.get ?? (() => NONE));
  // a scroll moves the mail under a still pointer: the hovered link's line goes (a focused one's stays, Codex critique #10)
  useEffect(() => {
    if (!shown || !peek) return;
    const scrolled = () => peek.hideHover();
    document.addEventListener("scroll", scrolled, { capture: true, passive: true });
    return () => document.removeEventListener("scroll", scrolled, true);
  }, [shown, peek]);
  const link = shown ?? last;
  return (
    <div aria-hidden data-testid="link-peek" data-shown={shown ? "" : undefined} className="group pointer-events-none absolute inset-x-0 z-20 overflow-hidden pt-4 [scrollbar-gutter:stable]" style={{ bottom }}>
      <div className={cn(column, "flex pb-2")}>
        {/* (always there, empty until a first link, so even the first one fades in; the box sits out by its padding, so its
            words start on the column's line) */}
        <p className="-ms-2.5 flex max-w-[calc(100%+var(--spacing)*2.5)] min-w-0 items-baseline rounded-lg bg-popover px-2.5 py-1 text-xs whitespace-nowrap text-muted-foreground opacity-0 shadow-menu transition-opacity duration-fast ease-motion group-data-shown:opacity-100">
          {link && (
            <>
              {link.scheme && <span className="shrink-0">{link.scheme}</span>}
              {/* a long host is cut at its start (its end is the site), and always keeps room beside the rest and a claimed site */}
              <span dir="rtl" data-testid="link-peek-host" className="max-w-[60%] min-w-0 shrink-0 truncate font-medium text-foreground">
                <bdi dir="ltr">{link.host}</bdi>
              </span>
              {link.rest && <span data-testid="link-peek-rest" className="min-w-0 truncate">{link.rest}</span>}
              {link.not && (
                <span data-testid="link-peek-not" className="min-w-0 shrink-0 truncate ps-2 font-medium text-destructive-ink max-w-[40%]">
                  {t("reader.link.not", { host: link.not })}
                </span>
              )}
            </>
          )}
        </p>
      </div>
    </div>
  );
}
