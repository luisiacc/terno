import { shortcutsFor, type Command } from "@terno/core";
import { t } from "@terno/i18n";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@terno/ui/components/dialog";
import { Shortcut } from "@terno/ui/components/shortcut";
import { useSetup } from "~/lib/first-run";
import { askReachable } from "~/lib/palette-open";
import { aiHidden } from "~/lib/ai";
import { useCanDraft } from "~/lib/ai-draft-state";
import { isMac } from "~/lib/select";
import { FORMATTING, SECTIONS, SIDEBAR } from "~/lib/shortcut-sections";
import { setApp, shownSurface, useApp } from "~/state/app";

export function ShortcutsDialog() {
  const open = useApp((s) => s.dialog === "shortcuts");
  // plan 147: no row with nothing behind it
  const canDraft = useCanDraft();
  // plan 432: listed wherever ⇧⌘K answers (Ask, Pro's offer on Ask, or why not), as the sidebar's row shows it
  const setupOpen = useSetup((st) => st.open);
  const canAsk = useApp((s) => askReachable(s, setupOpen));
  const spaces = useApp((s) => s.settings?.useSpaces === true);
  // plan 505: What matters' keys and People have nothing behind them
  const noAi = useApp(aiHidden);
  const calendar = useApp((s) => s.settings?.calendarEnabled === true);
  const hidden = (command: Command) =>
    (noAi && (command === "go.people" || command.startsWith("today."))) || (command === "compose.ai" && !canDraft) || (command === "ask.open" && !canAsk) || (command.startsWith("space.") && !spaces) || ((command.startsWith("calendar.") || command.startsWith("surface.")) && !calendar);
  // asked for in Calendar, Calendar's own keys lead
  const inCalendar = useApp((s) => shownSurface(s) === "calendar");
  const own = (section: (typeof SECTIONS)[number]) => section.title === "shortcuts.section.calendar";
  const sections = inCalendar ? [...SECTIONS.filter(own), ...SECTIONS.filter((s) => !own(s))] : SECTIONS;
  return (
    <Dialog open={open} onOpenChange={(o) => !o && setApp({ dialog: null })}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-3xl" data-testid="shortcuts-dialog">
        <DialogHeader>
          <DialogTitle>{t("shortcuts.title")}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-x-10 gap-y-5">
          {sections.filter((section) => section.rows.some(([command]) => !hidden(command))).map((section) => (
            <section key={section.title}>
              <h3 className="mb-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">{t(section.title)}</h3>
              <div className="space-y-1.5">
                {section.rows.filter(([command]) => !hidden(command)).map(([command, label]) => (
                  <div key={command} className="flex items-center justify-between gap-3 text-sm" data-testid={`shortcut-${command}`}>
                    <span className="text-muted-foreground">{t(label)}</span>
                    <span className="flex flex-wrap items-center justify-end gap-1">
                      {shortcutsFor(command, undefined, isMac).map((keys, i) => (
                        <span key={keys} className="inline-flex items-center gap-1">
                          {i > 0 && <span className="text-2xs text-muted-foreground">{t("shortcuts.or")}</span>}
                          <Shortcut keys={keys} />
                        </span>
                      ))}
                    </span>
                  </div>
                ))}
                {section.keys?.map(([keys, label]) => (
                  <div key={keys} className="flex items-center justify-between gap-3 text-sm" data-testid={`shortcut-keys-${label}`}>
                    <span className="text-muted-foreground">{t(label)}</span>
                    <Shortcut keys={keys} />
                  </div>
                ))}
              </div>
            </section>
          ))}
          <section>
            <h3 className="mb-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">{t("shortcuts.section.formatting")}</h3>
            <div className="space-y-1.5">
              {FORMATTING.map(([keys, label]) => (
                <div key={keys} className="flex items-center justify-between gap-3 text-sm" data-testid={`shortcut-format-${label}`}>
                  <span className="text-muted-foreground">{t(label)}</span>
                  <Shortcut keys={keys} />
                </div>
              ))}
            </div>
          </section>
          <section>
            <h3 className="mb-1.5 text-2xs font-medium tracking-wide text-muted-foreground uppercase">{t("shortcuts.section.sidebar")}</h3>
            <div className="space-y-1.5">
              {SIDEBAR.map(([keys, label]) => (
                <div key={keys} className="flex items-center justify-between gap-3 text-sm" data-testid={`shortcut-sidebar-${label}`}>
                  <span className="text-muted-foreground">{t(label)}</span>
                  <Shortcut keys={keys} />
                </div>
              ))}
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
