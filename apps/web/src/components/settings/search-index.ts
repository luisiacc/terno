import { aiFeaturesAvailable, allInboxOffered, managedOwnsAi, type Account, type Category } from "@terno/core";
import type { AppSettings } from "@terno/core/rpc";
import { L, getLocale, DEFAULT_LOCALE, t, type ParamsArg, type TextKey } from "@terno/i18n";
import type { FindEntry } from "~/lib/settings-find";
import type { SettingsTab } from "~/state/app";
import { settingsTabLabel } from "./tabs";

/** A catalog key t() renders with no parameters. */
type PlainKey = { [K in TextKey]: ParamsArg<K> extends [] ? K : never }[TextKey];

/** What decides whether a setting can exist here at all (not whether a switch above it is on: that's `under`). */
export interface FindContext {
  nativeSmtp?: boolean;
  settings: AppSettings;
  desktop: boolean;
  devMode: boolean;
  /** system notifications (desktop, or a browser that has them) and the unread badge */
  notifications: boolean;
  badge: boolean;
  /** AI summaries can run (their group shows only then) */
  summaries: boolean;
  /** the web build's own storage section (its engine) is in Storage */
  webStorage: boolean;
  /** the Agents section works here (desktop) */
  agents: boolean;
  /** the app updates itself (About's update preferences) */
  updater: boolean;
  /** plan 313: Terno can be made the default email app here (a packaged Mac app) */
  defaultMail: boolean;
  /** plan 366: Terno can open at sign-in here (Windows) */
  openAtLogin: boolean;
  /** plan 328: a source of contacts' photos is installed (the Mac app, or the written demo) */
  contactPhotos: boolean;
  /** how many accounts there are (plan 238: the all-accounts Inbox's switch is offered with several) */
  accounts: number;
  /** plan 320: My Account's Devices shows (under Pro, or saying syncing stopped) */
  devices: boolean;
}

export interface IndexEntry {
  id: string;
  tab: SettingsTab;
  /** the title of the group it sits in (none: the group has no title) */
  group?: PlainKey;
  /** a label that isn't in the catalog is a product's name ("Claude Code") */
  label: PlainKey | { text: string };
  /** left out when the row's hint takes a value (a provider, a number): the name and words still find it */
  hint?: PlainKey;
  /** related words, comma-separated, in the catalog so each language has its own */
  words?: PlainKey;
  /** shown only while this setting is on or chosen: a result for it opens that one when it isn't there */
  under?: string;
  /** one result per account or per category */
  scope?: "account" | "category";
  /** a page inside its section (AI → Drafting → Writing style) */
  page?: "style";
  /** plan 505: outside Settings → AI and What matters, a row about AI: not there while AI is hidden */
  ai?: true;
  /** whether it can exist here; with a scope, for that account */
  when?: (ctx: FindContext, account?: Account) => boolean;
}

const ai = (ctx: FindContext) => aiFeaturesAvailable(ctx.settings);
/** the user's own provider and keys: not under Dev mode's environment (plan 146) nor while Pro holds the AI (plan 298) */
const ownAi = (ctx: FindContext) => !ctx.settings.ai.fromEnv && !managedOwnsAi(ctx.settings.ai);
const accountAi = (_ctx: FindContext, account?: Account) => account?.ai !== false;
/** What matters is in the sidebar (todayOffered: a local build's Dev mode switch too) */
const shows = (c: FindContext) => ai(c) && (!c.devMode || c.settings.devAi === true) && c.settings.today?.show !== false;

/**
 * Plan 203: every setting Settings shows, in its order (sections as the sidebar has them, rows as each section draws
 * them). A row says which entry it is with `find` (parts.tsx); settings-search.test.ts keeps the two in step.
 */
export const SETTINGS_INDEX = [
  // General (plan 294: remote images, the sync window and Diagnostics moved out)
  { id: "general.language", tab: "general", label: "language.label", hint: "language.hint", words: "settings.find.words.language" },
  // plan 313: a packaged Mac app only
  { id: "general.defaultMail", tab: "general", label: "settings.general.defaultMail", words: "settings.find.words.defaultMail", when: (c) => c.defaultMail },
  { id: "general.openAtLogin", tab: "general", label: "settings.general.openAtLogin", words: "settings.find.words.openAtLogin", when: (c) => c.openAtLogin },
  // plan 278
  { id: "general.people", tab: "general", label: "settings.general.people", hint: "settings.general.people.hint", words: "settings.find.words.people" },
  { id: "general.notify", tab: "general", group: "settings.general.notifications", label: "settings.general.notify", words: "settings.find.words.notify", when: (c) => c.notifications },
  { id: "general.notifyPreview", tab: "general", group: "settings.general.notifications", label: "settings.general.notifyPreview", hint: "settings.general.notifyPreview.hint", when: (c) => c.notifications },
  { id: "general.badge", tab: "general", group: "settings.general.notifications", label: "settings.general.badge", hint: "settings.general.badge.hint", words: "settings.find.words.badge", when: (c) => c.badge && c.desktop },
  { id: "general.badgeWeb", tab: "general", group: "settings.general.notifications", label: "settings.general.badgeWeb", hint: "settings.general.badgeWeb.hint", words: "settings.find.words.badge", when: (c) => c.badge && !c.desktop },
  { id: "general.undoSend", tab: "general", group: "settings.general.writing", label: "settings.general.undoSend", words: "settings.find.words.undoSend" },
  { id: "general.undoSendTime", tab: "general", group: "settings.general.writing", label: "settings.general.undoSendTime", hint: "settings.general.undoSendTime.hint" },
  // plan 444: the sounds together
  { id: "general.uiSounds", tab: "general", group: "settings.general.sounds", label: "settings.general.uiSounds", hint: "settings.general.uiSounds.hint", words: "settings.find.words.uiSounds" },
  { id: "general.sendSound", tab: "general", group: "settings.general.sounds", label: "settings.general.sendSound", hint: "settings.general.sendSound.hint" },
  { id: "general.characterKeys", tab: "general", group: "settings.general.keyboard", label: "settings.general.characterKeys", hint: "settings.general.characterKeys.hint" },
  { id: "general.shortcuts", tab: "general", group: "settings.general.keyboard", label: "settings.general.shortcuts", hint: "settings.general.shortcuts.hint", words: "settings.find.words.shortcuts" },
  // plan 333
  { id: "general.tips", tab: "general", group: "settings.general.keyboard", label: "settings.general.tips", hint: "settings.general.tips.hint", words: "settings.find.words.tips" },

  // Accounts (plan 294: the accounts first, then what holds for all of them, then the Terno account)
  { id: "accounts.add", tab: "accounts", group: "account.list", label: "account.add", words: "settings.find.words.addAccount" },
  // All accounts' rows ahead of each account's (drawn below the list): a search for the sync window leads with the
  // default, not one account's override (Codex code review #1); search ties keep this order
  { id: "accounts.syncWindow", tab: "accounts", group: "account.all", label: "account.defaultSyncWindow", hint: "settings.general.syncWindow.hint", words: "settings.find.words.syncWindow" },
  // plan 207 (the owner): the accounts' numbers in the sidebar
  { id: "accounts.counts", tab: "accounts", group: "account.all", label: "account.counts", hint: "account.counts.hint", words: "settings.find.words.accountCounts" },
  // plan 326: Spaces
  { id: "spaces.use", tab: "spaces", label: "settings.spaces.use", hint: "settings.spaces.hint", words: "settings.find.words.spaces" },
  { id: "spaces.list", tab: "spaces", label: "settings.spaces.title", words: "settings.find.words.spaces" },
  // plan 475: Calendar
  { id: "calendar.use", tab: "calendar", label: "settings.calendar.use", hint: "settings.calendar.hint", words: "settings.find.words.calendar" },
  { id: "calendar.defaults", tab: "calendar", label: "calendar.defaults", hint: "calendar.defaultHint", words: "settings.find.words.calendarDefaults" },
  { id: "calendar.hours", tab: "calendar", label: "calendar.findHours", hint: "settings.calendar.hoursHint", words: "settings.find.words.calendar" },
  { id: "calendar.list", tab: "calendar", label: "settings.calendar.calendars", words: "settings.find.words.calendar" },
  { id: "calendar.accounts", tab: "calendar", label: "settings.calendar.accounts", words: "settings.find.words.calendar" },
  { id: "account.name", tab: "accounts", label: "account.name", hint: "account.name.hint", scope: "account" },
  { id: "account.sender", tab: "accounts", label: "account.sender", hint: "account.sender.hint", scope: "account" },
  { id: "account.color", tab: "accounts", label: "settings.color", scope: "account" },
  // plan 351: each account's default signatures (the signatures themselves are their own section)
  { id: "account.sendAs", tab: "accounts", label: "account.sendAs", hint: "account.sendAs.hint", words: "account.sendAs.words", scope: "account", when: (c, a) => a?.kind === "gmail" || !!c.nativeSmtp || !!a?.nativeSenders?.length },
  { id: "account.signatureNew", tab: "accounts", label: "account.signatureNew", words: "settings.find.words.signatures", scope: "account" },
  { id: "account.signatureReply", tab: "accounts", label: "account.signatureReply", words: "settings.find.words.signatures", scope: "account" },
  { id: "account.syncWindow", tab: "accounts", label: "account.syncWindow", words: "settings.find.words.syncWindow", scope: "account" },
  { id: "account.allInbox", tab: "accounts", label: "account.allInbox", hint: "account.allInbox.hint", words: "settings.find.words.allInbox", scope: "account", when: (ctx, a) => !!a && allInboxOffered(a, ctx.accounts) },
  { id: "account.separateTabs", tab: "accounts", label: "account.separateTabs", hint: "account.separateTabs.hint", words: "settings.find.words.separateTabs", scope: "account", when: (_c, a) => a?.kind === "gmail" },
  { id: "account.separateOther", tab: "accounts", label: "account.separateOther", hint: "account.separateOther.hint", words: "settings.find.words.separateOther", scope: "account", when: (_c, a) => a?.kind === "outlook" },
  // plan 211: where AI features can run; what depends on the account's AI only while it's on
  { id: "account.ai", tab: "accounts", label: "account.ai", hint: "account.ai.hint", scope: "account", when: ai },
  { id: "account.feed", tab: "accounts", label: "account.feed", hint: "account.feed.hint", scope: "account", when: ai },
  { id: "account.followups", ai: true, tab: "accounts", label: "account.followups", hint: "account.followups.hint", scope: "account", when: accountAi },
  { id: "account.instructions", ai: true, tab: "accounts", label: "aiDraft.account.instructions", hint: "aiDraft.account.instructionsHint", words: "settings.find.words.instructions", scope: "account", when: accountAi },
  { id: "account.replies", ai: true, tab: "accounts", label: "replies.account", hint: "replies.accountHint", scope: "account", when: accountAi },
  { id: "account.useGeneral", ai: true, tab: "accounts", label: "aiDraft.account.useGeneral", hint: "aiDraft.account.useGeneralHint", scope: "account", when: accountAi },
  { id: "account.connection", tab: "accounts", label: "account.status", words: "settings.find.words.connection", scope: "account" },
  { id: "account.sentCopies", tab: "accounts", label: "account.sentCopies", hint: "account.sentCopies.hint", scope: "account", when: (_c, a) => a?.kind === "imap" },
  { id: "account.recipientReceipts", tab: "accounts", label: "account.recipientReceipts", hint: "account.recipientReceipts.hint", scope: "account", when: (c, a) => a?.kind === "imap" || !!c.nativeSmtp || !!a?.nativeSenders?.length },
  { id: "account.remove", tab: "accounts", label: "account.remove", hint: "account.remove.hint", words: "settings.find.words.remove", scope: "account" },

  // My Account (plan 297): the plan, then the Terno account (Accounts' before)
  { id: "myAccount.plan", tab: "account", label: "pro.plan.title", words: "settings.find.words.plan" },
  { id: "accounts.owner", tab: "account", label: "account.owner.title", hint: "account.owner.footer", words: "settings.find.words.owner" },
  // plan 320: Devices, under Pro; its switches only once a second device is added (else the group opens)
  { id: "myAccount.devices", tab: "account", label: "devices.title", hint: "devices.footer", words: "settings.find.words.devices", when: (c) => c.devices },
  { id: "myAccount.devices.shareAi", ai: true, tab: "account", group: "devices.title", label: "devices.shareAi", under: "myAccount.devices", when: (c) => c.devices },
  { id: "myAccount.devices.syncSettings", tab: "account", group: "devices.title", label: "devices.syncSettings", hint: "devices.syncSettings.hint", under: "myAccount.devices", when: (c) => c.devices },

  // Appearance
  { id: "appearance.layout", tab: "appearance", group: "settings.appearance.list", label: "settings.appearance.layout", hint: "settings.appearance.layout.hint" },
  { id: "appearance.density", tab: "appearance", group: "settings.appearance.list", label: "settings.appearance.density", hint: "settings.appearance.density.hint", words: "settings.find.words.density" },
  { id: "appearance.preview", tab: "appearance", group: "settings.appearance.list", label: "settings.appearance.preview", hint: "settings.appearance.preview.hint", under: "appearance.layout" },
  { id: "appearance.style", tab: "appearance", label: "settings.appearance.style", hint: "settings.appearance.style.hint", words: "settings.find.words.style" },
  { id: "appearance.font", tab: "appearance", label: "settings.appearance.font", words: "settings.find.words.font" },
  { id: "appearance.motion", tab: "appearance", label: "settings.appearance.motion", hint: "settings.appearance.motion.hint", words: "settings.find.words.motion" },
  { id: "appearance.mode", tab: "appearance", label: "settings.appearance.mode", hint: "settings.appearance.mode.hint", words: "settings.find.words.mode" },
  { id: "appearance.lightTheme", tab: "appearance", label: "settings.appearance.lightTheme", words: "settings.find.words.theme" },
  { id: "appearance.darkTheme", tab: "appearance", label: "settings.appearance.darkTheme", words: "settings.find.words.theme" },
  { id: "appearance.htmlMail", tab: "appearance", group: "settings.appearance.messages", label: "settings.appearance.htmlMail", hint: "settings.appearance.htmlMail.hint" },
  { id: "appearance.remoteImages", tab: "appearance", group: "settings.appearance.messages", label: "settings.general.remoteImages", hint: "settings.general.remoteImages.hint", words: "settings.find.words.remoteImages" },
  { id: "appearance.siteIcons", tab: "appearance", group: "settings.appearance.messages", label: "settings.appearance.siteIcons", hint: "settings.appearance.siteIcons.hint", words: "settings.find.words.siteIcons" },
  { id: "appearance.contactPhotos", tab: "appearance", group: "settings.appearance.messages", label: "settings.appearance.contactPhotos", hint: "settings.appearance.contactPhotos.hint", words: "settings.find.words.contactPhotos", when: (c) => c.contactPhotos },
  { id: "appearance.forgetIcons", tab: "appearance", group: "settings.appearance.messages", label: "settings.appearance.forgetIcons" },
  { id: "appearance.customThemes", tab: "appearance", label: "settings.appearance.custom", hint: "settings.appearance.custom.footer", words: "settings.find.words.customThemes" },

  // What matters (plan 247): its own section, where it can exist; the rows' own rules
  { id: "whatMatters.show", tab: "whatMatters", label: "settings.whatMatters.show", hint: "settings.whatMatters.show.hint", words: "settings.find.words.whatMattersShow", when: ai },
  // plan 207: only while What matters shows (the row's own rule, todayOffered: a local build's Dev mode switch too)
  { id: "whatMatters.firstScreen", tab: "whatMatters", label: "firstScreen.setting", hint: "firstScreen.setting.hint", words: "settings.find.words.firstScreen", when: (c) => shows(c) },
  // (only while What matters opens first: the Inbox's number is hidden then)
  { id: "whatMatters.keepInboxCount", tab: "whatMatters", label: "firstScreen.keepInboxCount", hint: "firstScreen.keepInboxCount.hint", words: "settings.find.words.keepInboxCount", when: (c) => shows(c) && c.settings.firstScreen === "whatMatters" },
  { id: "whatMatters.finished", tab: "whatMatters", label: "today.settings.finished", hint: "today.settings.finishedHint", words: "settings.find.words.finished", when: ai },
  { id: "whatMatters.dated", tab: "whatMatters", group: "settings.whatMatters.finds", label: "ai.dated.switch", words: "settings.find.words.dated", when: ai },
  { id: "whatMatters.words", tab: "whatMatters", group: "settings.whatMatters.finds", label: "whatMatters.words.title", hint: "whatMatters.words.hint", words: "settings.find.words.whatMattersWords", when: ai },
  { id: "whatMatters.shown", tab: "whatMatters", group: "settings.whatMatters.senders", label: "settings.whatMatters.shown", hint: "settings.whatMatters.shown.hint", words: "settings.find.words.shown", when: ai },
  { id: "whatMatters.muted", tab: "whatMatters", group: "settings.whatMatters.senders", label: "settings.whatMatters.muted", hint: "settings.whatMatters.muted.hint", words: "settings.find.words.muted", when: ai },
  { id: "whatMatters.digest", tab: "whatMatters", group: "settings.whatMatters.morning", label: "settings.whatMatters.digest", words: "settings.find.words.digest", when: ai },
  { id: "whatMatters.digestExcluded", tab: "whatMatters", group: "settings.whatMatters.morning", label: "today.digest.excluded.title", hint: "today.digest.excluded.hint", under: "whatMatters.digest", when: ai },
  { id: "whatMatters.notify", tab: "whatMatters", group: "settings.whatMatters.morning", label: "settings.whatMatters.notify", hint: "settings.whatMatters.notify.hint", words: "settings.find.words.morningNotify", when: ai },
  { id: "whatMatters.time", tab: "whatMatters", group: "settings.whatMatters.morning", label: "settings.whatMatters.time", words: "settings.find.words.morningTime", when: ai },
  // with two accounts or more (with one, Accounts' own switch)
  { id: "whatMatters.accounts", tab: "whatMatters", label: "settings.whatMatters.accounts", hint: "settings.whatMatters.accounts.footer", words: "settings.find.words.feedAccounts", when: (c) => ai(c) && c.accounts > 1 },

  // Categories
  { id: "categories.smart", tab: "categories", label: "settings.categories.smart", hint: "settings.categories.smart.hint", words: "settings.find.words.smart" },
  { id: "categories.askAi", ai: true, tab: "categories", label: "settings.categories.askAi" },
  { id: "categories.new", tab: "categories", label: "settings.categories.new" },
  { id: "category.autoAdd", tab: "categories", label: "settings.categories.autoAdd", words: "settings.find.words.smart", scope: "category" },
  { id: "category.name", tab: "categories", label: "account.name", words: "settings.find.words.rename", scope: "category" },
  { id: "category.showInInbox", tab: "categories", label: "settings.categories.showInInbox", hint: "settings.categories.showInInbox.hint", scope: "category" },
  { id: "category.order", tab: "categories", label: "settings.categories.order", words: "settings.find.words.order", scope: "category" },
  { id: "category.color", tab: "categories", label: "settings.color", scope: "category" },
  { id: "category.delete", tab: "categories", label: "settings.categories.delete", hint: "settings.categories.delete.hint", scope: "category" },

  // Rules, Snippets
  { id: "filters.yours", tab: "filters", label: "filters.group.yours", hint: "filters.footer", words: "settings.find.words.filters" },
  { id: "snippets.list", tab: "snippets", label: "snippets.yours", words: "settings.find.words.snippets" },
  { id: "signatures.list", tab: "signatures", label: "signatures.yours", hint: "signatures.import.hint", words: "settings.find.words.signatures" },

  // AI (plan 505: hidden, only the way back)
  { id: "ai.hide", tab: "ai", label: "ai.hide", hint: "ai.hide.hint", words: "settings.find.words.hideAi" },
  { id: "ai.devNote", tab: "ai", label: "settings.dev.aiNote", hint: "settings.dev.aiNote.hint", when: (c) => c.settings.ai.fromEnv === true },
  { id: "ai.provider", tab: "ai", label: "ai.provider", hint: "ai.provider.hint", words: "settings.find.words.provider", when: ownAi },
  { id: "ai.service", tab: "ai", label: "ai.service", under: "ai.provider", when: ownAi },
  { id: "ai.endpoint", tab: "ai", label: "ai.endpoint", words: "settings.find.words.endpoint", under: "ai.provider", when: ownAi },
  { id: "ai.key", tab: "ai", label: "settings.find.apiKey", hint: "ai.key.hint", words: "settings.find.words.key", under: "ai.provider", when: ownAi },
  { id: "ai.model", tab: "ai", label: "ai.model", under: "ai.provider", when: ownAi },
  { id: "ai.test", tab: "ai", label: "ai.test", under: "ai.provider", when: ownAi },
  { id: "ai.drafting", tab: "ai", group: "aiDraft.settings.title", label: "aiDraft.settings.enabled", words: "settings.find.words.drafting" },
  { id: "ai.instructions", tab: "ai", group: "aiDraft.settings.title", label: "aiDraft.settings.instructions", hint: "aiDraft.settings.instructionsHint", words: "settings.find.words.instructions", under: "ai.drafting" },
  { id: "ai.sentMail", tab: "ai", group: "aiDraft.settings.title", label: "aiDraft.settings.sentMail", hint: "aiDraft.settings.sentMailHint", under: "ai.drafting" },
  { id: "ai.replies", tab: "ai", group: "aiDraft.settings.title", label: "replies.settings.switch", under: "ai.drafting" },
  { id: "ai.writingStyle", tab: "ai", group: "aiDraft.settings.title", label: "aiDraft.style.title", hint: "aiDraft.settings.styleHint", under: "ai.drafting" },
  { id: "ai.summaries", tab: "ai", group: "ai.summaries.title", label: "ai.summaries.switch", words: "settings.find.words.summaries", when: (c) => c.summaries },
  { id: "ai.ask", tab: "ai", group: "ai.ask.title", label: "ai.ask.switch", words: "settings.find.words.ask" },
  { id: "ai.followups", tab: "ai", group: "followups.title", label: "ai.followups.switch", words: "settings.find.words.followups" },
  { id: "ai.nudge", tab: "ai", group: "followups.title", label: "ai.followups.nudge", hint: "ai.followups.nudgeHint", under: "ai.followups" },
  { id: "ai.jev", tab: "ai", group: "ai.categorize.title", label: "ai.jev", hint: "ai.jev.hint", words: "settings.find.words.key", when: ownAi },
  { id: "ai.usage", tab: "ai", label: "ai.usage.label", hint: "ai.usage.hint", words: "settings.find.words.usage" },
  { id: "ai.limit", tab: "ai", label: "ai.limit.label", hint: "ai.limit.hint", words: "settings.find.words.usage" },

  // Speech (plan 587)
  { id: "speech.model", tab: "speech", label: "speech.installed", words: "settings.find.words.speech" },
  { id: "speech.language", tab: "speech", label: "speech.language", hint: "speech.language.hint" },
  { id: "speech.available", tab: "speech", label: "speech.available", words: "settings.find.words.speech" },
  // Writing style, a page of Drafting's
  { id: "style.profiles", tab: "ai", page: "style", label: "aiDraft.style.yours", words: "settings.find.words.styleProfiles" },
  { id: "style.study", tab: "ai", page: "style", group: "aiDraft.study.title", label: "aiDraft.study.action", hint: "aiDraft.study.hint" },
  { id: "style.rebuild", tab: "ai", page: "style", group: "aiDraft.study.title", label: "aiDraft.style.rebuild", hint: "aiDraft.style.rebuildHint" },
  { id: "style.clear", tab: "ai", page: "style", group: "aiDraft.style.startOver", label: "aiDraft.style.clear", hint: "aiDraft.style.clearHint" },

  // Agents
  { id: "agents.enabled", tab: "agents", group: "settings.agents.access", label: "settings.agents.enabled", hint: "settings.agents.enabled.hint", words: "settings.find.words.agents", when: (c) => c.agents },
  { id: "agents.level", tab: "agents", group: "settings.agents.access", label: "settings.agents.level", under: "agents.enabled", when: (c) => c.agents },
  { id: "agents.token", tab: "agents", group: "settings.agents.access", label: "settings.agents.token", under: "agents.enabled", when: (c) => c.agents },
  { id: "agents.claude", tab: "agents", group: "common.connect", label: { text: "Claude Code" }, when: (c) => c.agents },
  { id: "agents.codex", tab: "agents", group: "common.connect", label: { text: "Codex" }, when: (c) => c.agents },
  { id: "agents.claudeDesktop", tab: "agents", group: "common.connect", label: { text: "Claude Desktop" }, when: (c) => c.agents && c.desktop },
  { id: "agents.other", tab: "agents", group: "common.connect", label: "settings.agents.other", hint: "settings.agents.other.hint", when: (c) => c.agents },
  { id: "agents.skill", tab: "agents", group: "common.connect", label: "settings.agents.skill", when: (c) => c.agents && c.desktop },

  // Storage (plan 294: with Data's backup)
  { id: "storage.byMailbox", tab: "storage", label: "storage.byMailbox", hint: "storage.byMailbox.footer", words: "settings.find.words.storage" },
  { id: "storage.olderThan", tab: "storage", group: "storage.free", label: "storage.olderThan", words: "settings.find.words.storage" },
  { id: "storage.clearAi", tab: "storage", label: "storage.clearAi" },
  { id: "storage.export", tab: "storage", group: "settings.data.backup", label: "settings.data.export", hint: "settings.data.export.hint", words: "settings.find.words.backup" },
  { id: "storage.import", tab: "storage", group: "settings.data.backup", label: "settings.data.import", hint: "settings.data.import.hint", words: "settings.find.words.backup" },
  { id: "storage.engine", tab: "storage", group: "web.storage.title", label: "web.storage.engine", hint: "web.storage.engineHint", words: "settings.find.words.engine", when: (c) => c.webStorage },

  // Dev mode, About (plan 294: with General's Diagnostics)
  { id: "dev.proAi", tab: "dev", label: "settings.dev.proAi", hint: "settings.dev.proAi.hint", when: (c) => c.devMode },
  { id: "dev.env", tab: "dev", label: "settings.dev.env", when: (c) => c.devMode },
  { id: "about.version", tab: "about", label: "settings.find.version", words: "settings.find.words.version" },
  { id: "about.autoUpdate", tab: "about", group: "updates.settings.title", label: "updates.settings.auto", words: "settings.find.words.version", when: (c) => c.updater },
  { id: "about.channel", tab: "about", group: "updates.settings.title", label: "updates.settings.channel", words: "settings.find.words.channel", when: (c) => c.updater },
  // plan 332: the message field (or, in a copy that can't send, the row that says so)
  { id: "about.feedback", tab: "about", label: "about.feedback.title", words: "settings.find.words.feedback" },
  { id: "about.reports", tab: "about", group: "diag.settings.title", label: "diag.settings.reports", words: "settings.find.words.reports" },
  { id: "about.reportContents", tab: "about", group: "diag.settings.title", label: "diag.settings.contains", hint: "diag.settings.containsHint" },
  { id: "about.logs", tab: "about", group: "diag.settings.title", label: "diag.settings.logs", hint: "diag.settings.logsHint" },
] as const satisfies readonly IndexEntry[];

export type SettingId = (typeof SETTINGS_INDEX)[number]["id"];

const BY_ID = new Map<string, IndexEntry>(SETTINGS_INDEX.map((e) => [e.id, e]));

export function indexEntry(id: SettingId): IndexEntry {
  return BY_ID.get(id)!;
}

const text = (label: IndexEntry["label"]) => (typeof label === "string" ? t(label) : label.text);

/** A row's label when it names none of its own: its entry's. */
export function settingLabel(id: SettingId): string {
  return text(indexEntry(id).label);
}

/** A row's hint when it gives none of its own: its entry's, if it has one. */
export function settingHint(id: SettingId): string | undefined {
  const hint = indexEntry(id).hint;
  return hint ? t(hint) : undefined;
}

/** A catalog's comma-separated words, each trimmed. */
export const splitWords = (words: string) => words.split(",").map((w) => w.trim()).filter(Boolean);

/** The English name and words, searched too when Settings is in another language (the palette's rule). */
export function englishOf(entry: IndexEntry): string[] {
  if (getLocale() === DEFAULT_LOCALE) return [];
  const name = typeof entry.label === "string" ? L(entry.label).message : entry.label.text;
  return [name, ...(entry.words ? splitWords(L(entry.words).message) : [])];
}

/** Where a result goes: the section, the page in it, the account page or category disclosure that holds it. */
export interface FindTarget {
  id: SettingId;
  tab: SettingsTab;
  page: "style" | null;
  scope: { kind: "account" | "category"; id: number } | null;
  /** the row that shows it, when it isn't shown */
  under: SettingId | null;
}

/** The placement's weights: a section or group's title, and an account's or category's own name (plan 203). */
const PLACE = 2;
const ITEM = 3;

/**
 * The searchable settings in the current language, for what exists here now: one per entry, a scoped one once per
 * account or category. Built on every query (a few hundred compiled lookups), so nothing goes stale.
 */
export function findEntries(ctx: FindContext, accounts: readonly Account[], categories: readonly Category[]): FindEntry<FindTarget>[] {
  const out: FindEntry<FindTarget>[] = [];
  const names = new Map<string, number>();
  for (const { displayName } of accounts) names.set(displayName, (names.get(displayName) ?? 0) + 1);
  for (const raw of SETTINGS_INDEX) {
    const e: IndexEntry = raw;
    if (ctx.settings.hideAi && (e.ai || (e.tab === "ai" && e.id !== "ai.hide"))) continue;
    const section = { text: settingsTabLabel(e.tab), weight: PLACE };
    const page = e.page === "style" ? [{ text: t("aiDraft.settings.title"), weight: PLACE }, { text: t("aiDraft.style.title"), weight: PLACE }] : [];
    // a group named as its section ("Categories" in Categories) says nothing more
    const group = e.group && t(e.group) !== section.text ? [{ text: t(e.group), weight: PLACE }] : [];
    const words = [...(e.words ? splitWords(t(e.words)) : []), ...englishOf(e)];
    const smtp = ctx.nativeSmtp && e.id === "account.sendAs";
    if (smtp) {
      words.push(...splitWords(t("smtpSender.words")));
      if (getLocale() !== DEFAULT_LOCALE) words.push(...splitWords(L("smtpSender.words").message));
    }
    const base = { name: text(e.label), words, hint: smtp ? t("smtpSender.hint") : e.hint ? t(e.hint) : null };
    const target = { id: e.id as SettingId, tab: e.tab, page: e.page ?? null, under: (e.under ?? null) as SettingId | null };
    if (e.scope === "account") {
      for (const a of accounts) {
        if (e.when && !e.when(ctx, a)) continue;
        const name = names.get(a.displayName) === 1 ? a.displayName : `${a.displayName} · ${a.email}`;
        out.push({ key: `${e.id}:${a.id}`, ...base, place: [section, ...group, { text: name, weight: ITEM }], data: { ...target, scope: { kind: "account", id: a.id } } });
      }
    } else if (e.scope === "category") {
      for (const c of categories) {
        if (e.when && !e.when(ctx)) continue;
        out.push({ key: `${e.id}:${c.id}`, ...base, place: [section, ...group, { text: c.name, weight: ITEM }], data: { ...target, scope: { kind: "category", id: c.id } } });
      }
    } else if (!e.when || e.when(ctx)) {
      out.push({ key: e.id, ...base, place: [section, ...page, ...group], data: { ...target, scope: null } });
    }
  }
  return out;
}
