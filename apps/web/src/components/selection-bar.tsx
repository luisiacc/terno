import { shortcutsFor } from "@terno/core";
import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { Shortcut } from "@terno/ui/components/shortcut";
import { CheckCheck, X } from "@terno/ui/icons";
import { cn } from "@terno/ui/lib/utils";
import { PANE_TITLE, PANE_TITLE_TOP, READING_COLUMN } from "~/lib/pane-lines";
import { clearSelection, isMac, selectAll } from "~/lib/select";
import { DANGER, LEAD, useSelection, type SelectionAction } from "./selection-actions";

const SHOWN_ROWS = 8;

/** An action with its name and its key */
function BarButton({ action: { id, label, icon: Icon, command, run, disabled, tone } }: { action: SelectionAction }) {
  const keys = command ? shortcutsFor(command, undefined, isMac)[0] : undefined;
  return (
    <Button variant={tone === "lead" ? "default" : "outline"} data-testid={`bar-${id}`} disabled={disabled} onClick={run} aria-label={label} aria-keyshortcuts={keys} className={cn("justify-start gap-2", tone === "lead" && LEAD, tone === "danger" && DANGER)}>
      <Icon />
      {label}
      {keys && <Shortcut keys={keys} className="ms-auto" />}
    </Button>
  );
}

/**
 * Split, with two or more conversations selected (or "all N" of a view): what they are and what to do with them, in the
 * reader pane, like Apple Mail. List, which has no side pane, says it in a bar at the foot of the list (selection-dock.tsx).
 */
export function SelectionBar() {
  const { title, actions, rows, more } = useSelection();
  return (
    // where the reader's column starts, so the actions sit where the eye was, not across an empty pane
    // plan 160: its title on the reader subject's line and column; the container is the pane, not its scroller (whose
    // gutter would make the narrow steps start 8 px early, as the reader's and New message's don't)
    <section data-testid="selection-bar" className="@container h-full min-h-0 bg-(--pane-reader-fill)">
      <div className="h-full overflow-y-auto [scrollbar-gutter:stable]">
      <div data-reader-column className={cn(READING_COLUMN, PANE_TITLE_TOP, "flex flex-col items-start gap-5 pb-16")}>
        <div>
          <h2 className={cn(PANE_TITLE, "tabular")} data-testid="selection-count">
            {title}
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">{t("selection.hint")}</p>
        </div>
        {/* a mixed read state adds a button: the last one alone takes the row rather than leave a hole */}
        <div className="grid w-full max-w-md grid-cols-2 gap-2 [&>:last-child:nth-child(odd)]:col-span-2">{actions.map((a) => <BarButton key={a.id} action={a} />)}</div>
        <div className="-ml-2.5 flex items-center gap-2">
          {more && (
            <Button variant="ghost" size="sm" data-testid="bar-select-all" onClick={selectAll}>
              <CheckCheck /> {t("actions.selectAll")} <Shortcut keys="mod+a" className="ml-1" />
            </Button>
          )}
          <Button variant="ghost" size="sm" data-testid="bar-clear" onClick={clearSelection}>
            <X /> {t("selection.deselect")} <Shortcut keys="escape" className="ml-1" />
          </Button>
        </div>
        {/* plan 158: what they are, to check before acting on them */}
        {rows.length > 0 && (
          <ul data-testid="selection-rows" className="hairline-t flex w-full flex-col gap-1.5 pt-4 text-sm">
            {rows.slice(0, SHOWN_ROWS).map((r) => (
              <li key={r.id} className="flex min-w-0 gap-2">
                <span className="max-w-[40%] shrink-0 truncate font-medium">{r.fromName || r.fromEmail}</span>
                <span className="min-w-0 truncate text-muted-foreground">{r.subject || t("common.noSubject")}</span>
              </li>
            ))}
            {rows.length > SHOWN_ROWS && <li className="text-muted-foreground">{t("selection.andMore", { count: rows.length - SHOWN_ROWS })}</li>}
          </ul>
        )}
      </div>
      </div>
    </section>
  );
}
