import { t } from "@terno/i18n";
import { AtSign, UserRound, Bot, CalendarDays, HardDrive, Info, Layers, ListFilter, Mic, Palette, SlidersHorizontal, AiMark, Sun, Tag, Terminal, NotepadText, Signature } from "@terno/ui/icons";
import type { SettingsTab } from "~/state/app";

const LABEL_KEYS = {
  account: "settings.tab.account",
  general: "settings.tab.general",
  whatMatters: "today.title",
  appearance: "settings.tab.appearance",
  accounts: "settings.tab.accounts",
  spaces: "settings.spaces.title",
  calendar: "settings.tab.calendar",
  categories: "settings.tab.categories",
  filters: "settings.tab.filters",
  snippets: "settings.tab.snippets",
  signatures: "settings.tab.signatures",
  ai: "settings.tab.ai",
  speech: "settings.tab.speech",
  agents: "settings.tab.agents",
  storage: "settings.tab.storage",
  dev: "settings.tab.dev",
  about: "settings.tab.about",
} as const satisfies Record<SettingsTab, string>;

/** A section's name in the current language. */
export function settingsTabLabel(tab: SettingsTab): string {
  return t(LABEL_KEYS[tab]);
}

const tab = (value: SettingsTab, icon: typeof AtSign) => ({
  value,
  icon,
  /** read when rendered, so it follows the language */
  get label() {
    return settingsTabLabel(value);
  },
});

/** The settings sections, in sidebar order; the palette offers each as "Settings → <label>". */
type TabEntry = { readonly value: SettingsTab; readonly label: string; readonly icon: typeof AtSign };

export const SETTINGS_TABS: readonly TabEntry[] = [
  // plan 297: who you are and your plan, first
  tab("account", UserRound),
  tab("general", SlidersHorizontal),
  // plan 294: Accounts, the first thing set up, before how it all looks
  tab("accounts", AtSign),
  tab("appearance", Palette),
  // plan 247: only where What matters can exist (settingsTabs)
  tab("whatMatters", Sun),
  tab("categories", Tag),
  tab("filters", ListFilter),
  tab("snippets", NotepadText),
  tab("signatures", Signature),
  tab("ai", AiMark),
  // plan 587: after AI, not part of it: no provider, and there with AI hidden
  tab("speech", Mic),
  tab("agents", Bot),
  tab("storage", HardDrive),
  // plan 475: opt-in, near the bottom (Spaces stays last before About)
  tab("calendar", CalendarDays),
  // plan 326 (the owner): close to the bottom, before About
  tab("spaces", Layers),
  tab("about", Info),
];

/** Plan 146: a local build's own section, last. */
export const DEV_TAB: TabEntry = tab("dev", Terminal);

/**
 * Plan 247: the sections that exist here, in sidebar order: What matters only where it can exist (AI can run: the same rule
 * as its search entries), Dev mode last on a local build. The sidebar and the palette both read it.
 */
export function settingsTabs({ whatMatters, dev }: { whatMatters: boolean; dev: boolean }): readonly TabEntry[] {
  const tabs = whatMatters ? SETTINGS_TABS : SETTINGS_TABS.filter((e) => e.value !== "whatMatters");
  return dev ? [...tabs, DEV_TAB] : tabs;
}
