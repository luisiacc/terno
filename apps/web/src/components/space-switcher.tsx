/**
 * Plan 326: the space the window is in, at the top of the sidebar: its name (or "All accounts"), a menu to go to another
 * (each with its ⌃ key) and to Settings → Spaces. Only while spaces are on and one can be gone to.
 */
import { t } from "@terno/i18n";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuShortcut, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Shortcut } from "@terno/ui/components/shortcut";
import { cn } from "@terno/ui/lib/utils";
import { ChevronDown, Layers } from "@terno/ui/icons";
import { openSettings } from "~/lib/settings-place";
import { activeSpace, switchableSpaces, switchSpace } from "~/lib/spaces";
import { useApp } from "~/state/app";

const ALL = "";

export function SpaceSwitcher() {
  const spaces = useApp(switchableSpaces);
  const current = useApp((s) => activeSpace(s));
  if (spaces.length === 0) return null;
  const name = current?.name ?? t("space.all");
  return (
    <div className="mb-1">
      <DropdownMenu>
        <DropdownMenuTrigger
          data-testid="space-switcher"
          aria-label={t("space.switcher", { name })}
          className={cn(
            "group type-nav-strong flex h-(--nav-h) w-full items-center gap-2.5 rounded-(--nav-radius) px-2 text-left text-sidebar-accent-foreground outline-none transition-colors",
            "hover:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-sidebar-ring data-popup-open:bg-sidebar-hover",
          )}
        >
          <span data-slot="nav-icon" className="flex size-(--icon-nav) items-center justify-center text-sidebar-glyph">
            <Layers className="size-(--icon-nav)" />
          </span>
          <span className="min-w-0 flex-1 truncate" data-testid="space-switcher-name">{name}</span>
          <ChevronDown aria-hidden className="size-3 shrink-0 text-muted-foreground opacity-0 transition-opacity duration-fast group-hover:opacity-100 group-focus-visible:opacity-100 group-data-popup-open:opacity-100" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" sideOffset={4} className="w-60" data-testid="space-switcher-menu">
          <DropdownMenuRadioGroup value={current?.id ?? ALL} onValueChange={(id: string) => switchSpace(id === ALL ? null : id)}>
            <DropdownMenuRadioItem value={ALL} data-testid="space-switch-all">
              <span className="min-w-0 flex-1 truncate">{t("space.all")}</span>
              <DropdownMenuShortcut><Shortcut keys="ctrl+0" /></DropdownMenuShortcut>
            </DropdownMenuRadioItem>
            {spaces.map((space, i) => (
              <DropdownMenuRadioItem key={space.id} value={space.id} data-testid={`space-switch-${space.id}`}>
                <span className="min-w-0 flex-1 truncate">{space.name}</span>
                {i < 9 && <DropdownMenuShortcut><Shortcut keys={`ctrl+${i + 1}`} /></DropdownMenuShortcut>}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem data-testid="space-edit" onClick={() => openSettings("spaces")}>
            {t("space.edit")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
