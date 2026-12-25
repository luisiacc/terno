import { validSenderRef, isNativeRef } from "../types";
import { AGENT_ACCESS, type AgentsSetting } from "../agents";
import type { AttachmentRef } from "../attachments";
import { forwardExcludedSchema, type ForwardExcludedEntry } from "../forward-excluded";
import type { MailNotice } from "../attention";
import type { FirstScreen } from "../first-screen";
import { PAIR_CODE_RE, type DevicesState } from "../devices";
import type { ApplePurchase, AppleSubmitResult, PlanState } from "../plan";
import { LANGUAGE_SETTINGS, LOCALE_IDS, t, type LanguageSetting } from "@terno/i18n";
import { z } from "zod";
import { hasRecipient, isValidEmail, MAX_RECIPIENTS } from "../address";
import { TABS } from "../tabs";
import { INBOX_PARTS, type InboxPartsResult } from "../inbox-parts";
import { FORWARD_ADDRESSES_MAX_CHARS } from "../forwarding";
import { MESSAGE_ID_MAX } from "../mail-link";
import { SPACE_ACCOUNTS_MAX, SPACE_NAME_MAX, SPACES_MAX, type Space, type SpaceMoved, type SpacesSnapshot } from "../spaces";
import { type CalendarWorkHours, CALENDAR_ALERTS_MAX, CALENDAR_GUESTS_MAX, CALENDAR_NOTES_MAX, CALENDAR_RANGE_MAX_MS, CALENDAR_TITLE_MAX } from "../calendar";

/** plan 443: accounts kept in view while the sidebar's Accounts is collapsed (far more than anyone connects) */
export const SIDEBAR_PINNED_MAX = 200;
import {
  AI_PROVIDER_IDS,
  COMPATIBLE_PRESETS,
  type AiErrorKind,
  type AiSummarizeResult,
  type AiSummariesStatus,
  type AiSummaryRead,
  type AiProviderId,
  type Capabilities,
  type CompatiblePreset,
  type ModelInfo,
  type PresetDescriptor,
  type ProviderDescriptor,
  type DevAiProvider,
} from "../ai";
import { FOLLOWUP_REPLY_MAX, type FollowupRow, type FollowupsSetting, type FollowupsSnapshot } from "../followups";
import { PEOPLE_FILTER_ACCOUNTS_MAX, PEOPLE_LAST_MAX, PEOPLE_PINNED_MAX, PEOPLE_WITHIN, peoplePins, PERSON_CONVERSATIONS_MAX, type PeopleIndexState, type PeopleList, type PeopleSearch, type PersonPage, type PeoplePinEdit, type PersonPin } from "../people-view";
import { DATED_ITEMS_MAX, type DatedRow, type DatedSetting } from "../dated";
import { HANDOFF_ITEMS_MAX, type Handoff, type HandoffItem } from "../handoff";
import type { DatedMute, MuteOffer } from "../dated-mutes";
import { PREFERENCES_TEXT_MAX, type WhatMattersPreferences } from "../preferences";
import { DIGEST_CANDIDATES_MAX, HISTORY_PAGE, NOT_NEWSLETTERS_OVER, type DigestRow, type NotNewsletter, type ShownSender, type TodayHistoryPage, type TodayList, type TodaySetting } from "../today";
import { REPLY_ANSWER_KINDS, REPLY_ANSWER_LABEL_MAX, type AiPrepareReply, type AiReplyEvent, type PreparedReply, type RepliesSetting } from "../replies";
import type { ActionPreviewInfo, ActionRowTag, AiActionApplied, AiActionCheck, AiActionEvent, AiActionStart } from "../actions";
import { ASK_QUESTION_MAX, ASK_RPC_TIMEOUT_MS, ASK_SOURCES_MAX, type AiAskEvent, type AiAskResult, type AskConversationSummary, type AskOlderOffer, type AskSourceView, type AskTurn } from "../ask";
import { BODY_READ_MAX } from "../writing/body";
import { FILL_GAPS_MAX, GENERATION_TEXT_MAX, WRITING_INSTRUCTIONS_MAX, WRITING_ONE_OFF_MAX, WRITING_REFERENCES_MAX, type AiComposeDelta, type AiFillDelta, type AiComposeResult, type AiIntentResult, type AiStudyProgress, type WritingPrefs, type WritingProfileView, type WritingStatus, type WritingStudyResult } from "../writing/contract";
import type { AlwaysScope, CategoryModelStats, Prediction, QuickActions } from "../categorize/bulk";
import type { I18nRef } from "./envelope";
import { ORIGINAL_PIECE, type OriginalResult } from "../original";
import { MAX_INCOMING_MIME_BYTES } from "../attachments";
import type { AutoCategorize } from "../categorize/policy";
import type { LearnedProposal } from "../learning/propose";
import { SIMILAR_ACTIONS, type SimilarOffers } from "../similar";
import { UNSUBSCRIBE_METHODS } from "../unsubscribe";
import type { Placement } from "../placement";
import { REMOVABLE_BUCKETS, STORAGE_AGES, type StorageReport } from "../storage";
import { filterRuleSchema, type Filter, type FilterRule } from "../rules/schema";
import { LIST_FILTERS, type ListFilter } from "../list-filter";
import type { PersonRule } from "../people";
import { snippetFieldsSchema, snippetIdSchema, type Snippet } from "../snippets";
import { draftChecksSchema, type DraftChecks } from "../writing/before-send";
import { draftSignatureSchema, signatureFieldsSchema, signatureIdSchema, signatureImageHashSchema, SIGNATURE_IMAGE_MAX, SIGNATURE_TEXT_MAX, type DraftSignature, type Signature } from "../signatures";
import { customThemesSchema, DESIGN_IDS, isStyleFont, type CustomTheme, type DesignFonts, type DesignId, type DesignPalettes, type MotionMs } from "../themes";
import {
  CATEGORY_AI_NOTE_MAX,
  CATEGORY_COLORS,
  RETIRED_COLORS,
  FOLDER_NAME_MAX,
  FOLDER_VIEWS,
  REMINDER_KINDS,
  REMINDERS_MAX,
  PINS_MAX,
  VIEWS,
  type Account,
  type ConnectedAccount,
  type Pin,
  type Reminder,
  type Category,
  type Folder,
  type FavoriteFolder,
  type FavoriteFoldersSnapshot,
  type FolderRename,
  type Counts,
  type OpState,
  type ThreadDetail,
  type ThreadSummary,
} from "../types";

const id = z.number().int().positive();

// plan 475: a time as written (a region's wall time, a floating one, a date), and what the event editor saves
const calendarLocal = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/);
const calendarTimeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("zoned"), local: calendarLocal, zone: z.string().min(1).max(64) }),
  z.object({ kind: z.literal("floating"), local: calendarLocal }),
  z.object({ kind: z.literal("date"), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }),
]);
const calendarRepeatSchema = z.object({
  monthly: z.object({ week: z.union([z.literal(-1), z.number().int().min(1).max(5)]), weekday: z.number().int().min(0).max(6) }).optional(),
  freq: z.enum(["daily", "weekly", "monthly", "yearly"]),
  interval: z.number().int().min(1).max(999),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
  count: z.number().int().min(1).max(9999).optional(),
  until: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});
const calendarDraftSchema = z.object({
  calendarId: id,
  title: z.string().max(CALENDAR_TITLE_MAX),
  location: z.string().max(1000).nullable().optional(),
  notes: z.string().max(CALENDAR_NOTES_MAX).nullable().optional(),
  meetingUrl: z.string().max(4096).nullable().optional(),
  start: calendarTimeSchema,
  end: calendarTimeSchema,
  allDay: z.boolean(),
  repeat: calendarRepeatSchema.nullable().optional(),
  visibility: z.enum(["default", "private", "public", "confidential"]).optional(),
  emailAlerts: z.array(z.number().int().min(0).max(40_320)).max(CALENDAR_ALERTS_MAX).optional(),
  alerts: z.array(z.number().int().min(0).max(40_320)).max(CALENDAR_ALERTS_MAX).optional(),
  busy: z.boolean().optional(),
  protection: z.object({ before: z.number().int().min(0).max(240), after: z.number().int().min(0).max(240), departure: z.boolean(), kind: z.enum(["busy", "focus", "away"]) }).nullable().optional(),
  sourceMessageId: id.nullable().optional(),
  guests: z.array(z.object({ optional: z.boolean().optional(), email: z.string().trim().min(3).max(320), name: z.string().max(200).nullable() })).max(CALENDAR_GUESTS_MAX).optional(),
}).refine((d) => (d.alerts?.length ?? 0) + (d.emailAlerts?.length ?? 0) <= CALENDAR_ALERTS_MAX);
/** plan 249: a dated item's id, or (negative) one the user's words brought */
const datedId = z.number().int().refine((n) => n !== 0);
/** plan 210: a history line's key (`HistoryKey`) */
const historyKey = z.object({ at: z.number().int().nonnegative(), src: z.union([z.literal(0), z.literal(1), z.literal(2), z.literal(3), z.literal(4)]), id });
/** plan 210 (iteration 2): a What matters row's id ("dated:42", "promise:7", "waiting:12", "reminder:12") */
// plan 249: an item the user's words brought is a dated row with a negative id
const feedRowId = z.string().regex(/^(?:dated:-?|promise:|waiting:|reminder:)\d{1,15}$/);
/** plan 210 (iteration 4): a hand-off saved with its forward's draft (`parseHandoff` reads it back the same way) */
const handoff = z.object({ items: z.array(z.object({ source: z.enum(["dated", "promise"]), id, revision: z.number().int().min(0), named: z.boolean().optional(), answered: z.boolean().optional(), row: z.number().int().min(0).max(HANDOFF_ITEMS_MAX - 1).optional() }).strict()).min(1).max(HANDOFF_ITEMS_MAX) }).strict();
/** days of mail an account downloads (settings, an account, connecting one) */
const syncWindow = z.number().int().min(7).max(3650);
const ids = z.array(id).min(1).max(5000);
const cursor = z.object({ lastDate: z.number(), id: z.number().int() });
/** a search cursor also names the query and the store revision it was minted at (older renderers send only the keyset) */
const searchCursor = cursor.extend({
  revision: z.object({ epoch: z.string().max(100), seq: z.number().int().min(0) }).optional(),
  queryKey: z.string().max(5000).optional(),
});
// core's own check (plan 34): zod's email() refuses RFC-valid local parts (a/b, a=b) and Unicode domains, which the builders send as punycode
const address = z.object({ name: z.string().max(300), email: z.string().max(320).refine(isValidEmail, "Invalid email address") });
const senderRef = z.string().max(364).refine(validSenderRef);
export const aliasSignatureSchema = z.object({ email: senderRef, mode: z.enum(["new", "reply"]), id: signatureIdSchema.nullable() });
/** a draft keeps recipients as typed, unfinished ones too ("bob@"); addresses are validated when it is sent */
export const attachmentRefSchema = z.object({
  assetId: z.string().uuid(), filename: z.string().min(1).max(180), mime: z.string().max(120), size: z.number().int().min(0).max(18 * 1024 * 1024), contentId: z.string().max(300).nullable().optional(),
}).strict();
const attachmentRefs = z.array(attachmentRefSchema).max(100);
const assetRequest = z.object({ accountId: id, assetId: z.string().uuid() }).strict();
const draftAddress = z.object({ name: z.string().max(300), email: z.string().max(320), auto: z.literal(true).optional() });

/** Plan 185: a kept file an agent may read (its place checked), by the asset the sidecar reads it with. */
/** Plan 249: what the windows show of the words (Settings' row, the gear): the record, the draft, the background work. */
export interface WhatMattersWordsState {
  preferences: WhatMattersPreferences;
  draft: { text: string | null; seq: number } | null;
  status: {
    applying: { left: number; total: number } | null;
    looking: { left: number } | null;
    blockedBy: { kind: AiErrorKind; message: string; i18n?: I18nRef } | null;
  };
}

export interface AgentAttachment {
  accountId: number;
  assetId: string;
  filename: string;
  mime: string;
  size: number;
  place: "inbox" | "archive" | "spam" | "trash";
}

const agentAttachmentRequest = z.object({
  threadId: id,
  messageId: id,
  /** get_thread's: the kept file's asset id */
  attachmentId: z.string().max(80),
  /** the owner's rule: Spam and Trash only when the agent asks */
  includeSpamTrash: z.boolean().default(false),
}).strict();

export interface ThreadPage {
  items: ThreadSummary[];
  nextCursor: { lastDate: number; id: number } | null;
}

export interface SearchPage extends ThreadPage {
  nextCursor: { lastDate: number; id: number; revision: { epoch: string; seq: number }; queryKey: string } | null;
  strategy: string;
  tookMs: number;
  /** false while some accounts still have bodies pending indexing */
  complete: boolean;
}

/** Per-provider choices, kept when switching providers back and forth. */
export interface AiProfile {
  model: string;
  baseURL?: string;
  preset?: CompatiblePreset;
}

export interface AiSettings {
  /** plan 146: this comes from a local build's environment, not from what's saved: a saved key or provider changes nothing */
  fromEnv?: boolean;
  provider: AiProviderId;
  model: string;
  baseURL: string | null;
  preset: CompatiblePreset | null;
  /** keys never cross to the renderer: only whether one is saved and its last 4 characters */
  hasKey: boolean;
  /** plan 145: this provider can't run without a key */
  needsKey?: boolean;
  /** the saved key was sealed by Única and couldn't be moved to Terno's keychain: it has to be saved again */
  keyUnreadable: boolean;
  keyHint: string | null;
  /** the endpoint origin the saved key belongs to; it is only sent there */
  keyOrigin: string | null;
  /** the key may be used with the current endpoint (false: the endpoint changed since; confirm it or save a new key) */
  keyConfirmed: boolean;
  /** the model runs on this Mac */
  local: boolean;
  capabilities: Capabilities | null;
  profiles: Partial<Record<AiProviderId, AiProfile>>;
  /**
   * whether each keyed provider has a key, the current one too: on Claude or OpenAI they decide what runs (plan 168's
   * `routeFor`). A task's own choice (plan 131) is no longer read or written: a stored one stays where it is, unused.
   */
  keys: Partial<Record<AiProviderId, { hasKey: boolean; keyHint: string | null; keyUnreadable?: boolean; keyOrigin?: string | null; keyConfirmed?: boolean }>>;
  /** a ceiling on what background AI may spend in a calendar month, in US dollars; 0: none */
  monthlyLimitUsd: number;
  /** plan 298: whether Terno AI (Pro's) runs every job instead of what's set up here; absent: off (an older backend) */
  managed?: ManagedAi;
  /** plan 505: AI is hidden (`hideAi`): nothing runs, whatever is set up here; derived on read, never stored */
  hidden?: boolean;
}

/**
 * Plan 298 (revisions 7 and 8): Terno AI's readiness, as the backend sees Pro, the user's yes and the guard. `off`: not
 * Pro, what's set up here runs; `needsConsent`: Pro, waiting for the user's yes (nothing runs); `on`; `paused`: the
 * guard stopped it until `pausedUntil` (ms). Under Pro the saved providers are kept, unused; `ownNeedsConfirm`: Pro
 * ended, and they wait for the user's word before any mail goes to them again (nothing runs).
 */
export const MANAGED_AI_STATES = ["off", "needsConsent", "on", "paused", "ownNeedsConfirm"] as const;
export type ManagedAiState = (typeof MANAGED_AI_STATES)[number];
export interface ManagedAi {
  state: ManagedAiState;
  pausedUntil: number | null;
}

/**
 * Plan 141: Ask your mail. On by default, since nothing runs until someone asks. An older profile may still hold
 * `acknowledged` and `checkAcknowledged` (the per-use consent plan 131 removed): left in place, read by nothing.
 */
export interface AskSetting {
  enabled: boolean;
}

export interface AiSummariesSetting {
  enabled: boolean;
  enabledAt: number | null;
}

/** What AI use has cost so far on the user's own keys (plan 131). */
export interface AiUsageReport {
  today: { requests: number; usd: number };
  month: { requests: number; usd: number };
  monthBackgroundUsd: number;
  /** plan 141: questions this month, a person's own requests: counted, and outside the ceilings */
  monthAsk: { requests: number; usd: number };
  /** some of the month's figure is an estimate, counted high: a price nobody told us, or usage a provider didn't report */
  estimated: boolean;
}

/** Plan 187: none, one or two lines of preview under a three-line row's subject. */
export const PREVIEW_LINES = [0, 1, 2] as const;
export type PreviewLines = (typeof PREVIEW_LINES)[number];
/** plan 427: where a phone row's sender line sits, over the subject or under the preview */
export const PHONE_SENDER_LINES = ["above", "below"] as const;
export type PhoneSenderLine = (typeof PHONE_SENDER_LINES)[number];
/** plan 455: what a swipe on a phone's conversation does, each way (`none`: that way doesn't swipe) */
export const PHONE_SWIPE_ACTS = ["read", "archive", "trash", "star", "none"] as const;
export type PhoneSwipeAct = (typeof PHONE_SWIPE_ACTS)[number];

export interface AppSettings {
  /** plan 146: Dev mode's Pro AI switch; always false outside a local build */
  devAi: boolean;
  /** nothing leaves this Mac except mail with the user's own servers (and loopback AI) */
  localMode: boolean;
  /** the MODE (name kept from v1): follow the OS, or always light / dark */
  theme: "system" | "light" | "dark";
  /** plan 15: the design (Style): typography, shape, density and component variants */
  design: DesignId;
  /** the palette used in light mode: "design" (the design's own, the default), a built-in id or `custom:<id>` */
  lightTheme: string;
  darkTheme: string;
  /** the palette chosen before designs, offered first under Colors (plan 15); null when there was none */
  previousLightTheme: string | null;
  previousDarkTheme: string | null;
  /** plan 138: what each style was left with, taken back on returning to it (switchDesign) */
  designPalettes: DesignPalettes;
  /** plan 245: the font each style was given instead of its own; no entry is the style's own */
  designFonts: DesignFonts;
  /** every animation's base duration; 0 turns animation off */
  motionMs: MotionMs;
  /** auto: uncolored mail takes the theme's colors, designed mail sits on a light paper card; paper: always the card */
  htmlMailAppearance: "auto" | "paper";
  customThemes: CustomTheme[];
  density: "comfortable" | "compact";
  /** plan 24: the conversation beside the list (split), or the list full width with the conversation opening in its place (list) */
  layout: "split" | "list";
  /** plan 187: how many lines of each message a three-line row shows under its subject */
  previewLines: PreviewLines;
  /** plan 423: the phone's own (never synced or exported): how many lines its rows show under the subject */
  phonePreviewLines: PreviewLines;
  /** plan 427: the phone's own too: its rows' sender line over the subject or under the preview */
  phoneSenderLine: PhoneSenderLine;
  /** plan 454: the phone's own too: its lists of conversations as cards on a tinted page, not rows parted by hairlines */
  phoneListCards: boolean;
  /** plan 530: the phone's own too: What matters on its field of light ("Fun mode") */
  phoneFunMode: boolean;
  /** plan 455: the phone's own too: what a conversation's swipe to the right does (its leading side), and to the left */
  phoneSwipeRight: PhoneSwipeAct;
  phoneSwipeLeft: PhoneSwipeAct;
  remoteImages: "ask" | "always";
  ai: AiSettings;
  /** plan 183: off until the user turns it on; what connected agents may do */
  agents: AgentsSetting;
  syncWindowDays: number;
  /** what the categorization engine may do with new mail */
  autoCategorize: AutoCategorize;
  /** plan 134: let the AI place new mail the filters and the engine can't (it suggests; a calibrated model may file) */
  aiCategorize: boolean;
  /** plan 134: the switch was on when it came to send more mail, and went off once: Settings → Categories says so, once */
  aiCategorizeWidened: boolean;
  /** plan 132: summarize new mail as it arrives (off unless the user turns it on: it sends mail with no click); mail from before `enabledAt` never */
  summaries: AiSummariesSetting;
  ask: AskSetting;
  /** plan 142; plan 211: on by default wherever AI runs, mail already here checked by the backend, each account once */
  followups: FollowupsSetting;
  /** plan 144: off by default; the switch is the consent */
  replies: RepliesSetting;
  /** plan 145 */
  today: TodaySetting;
  /** plan 204: dates in new mail; plan 211: on by default wherever AI runs, mail already here checked by the backend, each account once */
  dated: DatedSetting;
  /** anonymous error reports (builds with a DSN, outside local mode): ask each time, send, or never */
  errorReports: "ask" | "always" | "never";
  /** the UI language: follow the system, or a locale Terno ships (@terno/i18n LOCALES) */
  language: LanguageSetting;
  /** plan 158: Send holds a message for a few seconds in the backend's own queue, with Undo */
  undoSend: boolean;
  /** plan 188 (WCAG 2.2.1): how long Undo send holds it */
  undoSendSeconds: import("../types").UndoSendSeconds;
  /** plan 188 (WCAG 2.1.4): shortcuts made of character keys alone (e, #, j, g i…); off, only named keys and chords act */
  characterKeys: boolean;
  /** plan 170: a soft whoosh once a message goes (Send now or held; never Send later) */
  sendSound: boolean;
  /** plan 444: soft wooden taps for pointer clicks, right-click menus and buttons (off until turned on) */
  uiSounds: boolean;
  /** plan 505: no AI and no Terno Pro offer anywhere in the app, and no mail to a model (off until turned on, in Settings → AI only) */
  hideAi: boolean;
  /** plan 333: short hints about what hasn't been tried yet (tips, the key after the mouse), at most one a day */
  tips: boolean;
  /**
   * Plan 22: website icons for senders, loaded from each sender's own site. Unset it follows the
   * mode (on in connected mode, off in local mode); the user's choice sticks.
   */
  senderIcons: boolean;
  /**
   * Plan 328: the contacts' photos from the Mac's Contacts, kept in memory only. Per install: never exported, and turned
   * on only through `contactPhotos.enable` (macOS asks first); off by default, and an older profile reads it as off.
   */
  contactPhotos: boolean;
  /** plan 41: the sidebar's one number on the Dock icon (the web: the installed app's icon); plan 207: the first screen's */
  dockBadge: boolean;
  /**
   * Plan 475 §11: Calendar is opt-in, per device: off, Terno is the mail client alone (no switch, no calendar reads, no
   * calendar sync or agent tools); on, the Mail · Calendar switch and the Terno calendar. Never synced to other devices.
   */
  calendarEnabled: boolean;
  /** plan 533: Add account last brought in the calendar too, or the mail alone; null: never picked (as Calendar is here). Per device. */
  addAccountCalendar: boolean | null;
  calendarDefaults: {
    calendarId: number | null;
    duration: number;
    reminder: number | null;
    weekStart: 0 | 1 | null;
    zone: string | null;
  };
  calendarWorkHours: CalendarWorkHours;
  /** plan 207: the screen the app opens on, and so the one number the sidebar and the Dock show; null: not asked yet (the Inbox) */
  firstScreen: FirstScreen | null;
  /** plan 207 (the owner): with What matters first, the Inbox's unread count still shows in the sidebar (off: hidden) */
  keepInboxCount: boolean;
  /** plan 207 (the owner): each account's unread count beside its name in the sidebar (off: none) */
  accountCounts: boolean;
  /** plan 41: system notifications for important new mail while Terno runs */
  notifications: boolean;
  /** plan 41: notifications name the sender and the subject (off: only how many) */
  notificationPreview: boolean;
  phoneMailPush: boolean;
  /** plan 107: folders below Starred, in the order added (set through folders.favorite, never settings.update) */
  favoriteFolders: FavoriteFolder[];
  /** plan 326: spaces offered (Settings → Spaces); off by default */
  useSpaces: boolean;
  /** plan 326: the spaces, in their order (set through spaces.edit, never settings.update) */
  spaces: Space[];
  /** plan 443: the sidebar's Accounts collapsed (this Mac's) */
  sidebarAccountsFolded: boolean;
  /** plan 443: the accounts shown even while Accounts is collapsed, by id (this Mac's) */
  sidebarPinnedAccounts: number[];
  /** plan 456: the people pinned to People's top, newest first (changed one at a time through people.pin; synced) */
  peoplePinned: PersonPin[];
}

/** Plan 22: an icon the backend has for an address: `id` names its bytes (icons.data), `v` changes when they do. */
export interface IconRef {
  id: string;
  v: number;
  /** the smaller side in px (SVG: 512) */
  px: number;
  /** drawn edge to edge (touch icons); otherwise centered on a tile */
  full: boolean;
  /** plan 328: a contact's photo (from the Mac's Contacts): it fills the avatar's circle, never measured as a logo */
  photo?: true;
}

/** Plan 328: what macOS lets Terno see of Contacts (CNAuthorizationStatus). */
export type ContactsAccess = "notDetermined" | "denied" | "restricted" | "authorized";

/** An address's icon, none (initials), or "again": dropped from a full queue, ask again while it's still shown. */
export type IconAnswer = IconRef | null | "again";

/** The person this install belongs to (the future Terno account). Verification evidence stays in the backend. */
export interface OwnerIdentity {
  userId: string;
  email: string;
  displayName: string;
  provider: "gmail" | "imap" | "outlook";
  verifiedBy: "google_oauth" | "imap_login" | "microsoft_oauth";
  verifiedAt: number | null;
  /** adopted from an existing install's first account, not verified by a fresh login */
  migrated: boolean;
  /** the connected mailbox it was verified with; null once that mailbox is removed */
  accountId: number | null;
  createdAt: number;
  updatedAt: number;
}

/** What the host running the backend can do (the renderer gates features on it). */
export interface HostCapabilities {
  nativeSmtp?: boolean;
  /** IMAP/SMTP accounts (raw TCP sockets) */
  imap: boolean;
  /** the MCP server for Claude Code / Codex (a local socket) */
  agents: boolean;
  /** sync keeps running with the window closed */
  backgroundSync: boolean;
  /** how local mode is enforced: "pinned" = names resolved and pinned, the renderer fenced by main; "browser" = only literal loopback hosts, no pinning, nothing outside Terno's own requests */
  network: "pinned" | "browser";
  /** plan 22: website icons can be fetched (desktop; a browser can't read other sites' icons) */
  siteIcons?: boolean;
  /** plan 328: a source of contacts' photos is installed (the Mac app's Contacts helper, or the written demo's faces) */
  contactPhotos?: boolean;
}

export interface HostInfo {
  /** plan 370 §2 (4): the phone's engine says it's the phone's, never the web's */
  kind: "desktop" | "web" | "mobile";
  capabilities: HostCapabilities;
  /** the storage adapter ("sqlite-node-sqlite", "sqlite-wasm-opfs", "indexeddb", …) */
  storage?: string;
}

/**
 * Plan 451: what the backend's syncing is doing and did lately, copied from the phone's connection line by a long press
 * for a report. Memory only, and nothing of the mail: account ids and kinds, states, steps, times and catalog keys.
 */
export interface SyncDetails {
  at: number;
  /** the backend's word on the network, its reconnect count, Google's request slots in flight, and whether a sync pass's (background) request may start */
  online: boolean;
  epoch: number;
  providerPending: number;
  providerAvailable: boolean;
  /** the provider requests in flight and the last ones to end: start, endpoint kind, HTTP status or failure name */
  requests: {
    inFlight: { startedAt: number; endpoint: string; answered: number | null }[];
    recent: { startedAt: number; ms: number; endpoint: string; outcome: number | string }[];
  };
  /** the host's last network words, oldest first */
  network: { at: number; online: boolean; reason: string }[];
  /** plan 540: the phone's push: whether Terno's server holds this phone's address, how many mailboxes it hears of, and when that's renewed; null: no push here */
  push: { registered: boolean; watching: number; renewAt: number | null } | null;
  accounts: {
    id: number;
    kind: string;
    status: string;
    connection: { state: string; retryAt: number | null } | null;
    /** the error's catalog key, never its text */
    error: string | null;
    paused: boolean;
    ready: boolean;
    retry: { at: number | null; failures: number; waiting: boolean };
    /** a pass runs (`syncing`), one more is asked after it (`again`), or one waits for Google's admission */
    syncing: boolean;
    again: boolean;
    admission: boolean;
    /** a pass shows here until its run settles, with the outcome it said meanwhile */
    running: { startedAt: number; step: string; stepAt: number; quick: boolean; said: string | null }[];
    passes: { startedAt: number; endedAt: number; step: string; outcome: string; quick: boolean }[];
  }[];
}

export interface Bootstrap {
  host: HostInfo;
  accounts: Account[];
  categories: Category[];
  /** plan 68: every account's own folders */
  folders: Folder[];
  counts: Counts;
  settings: AppSettings;
  owner: OwnerIdentity | null;
  /** demo builds have no owner (and say so) */
  demo: boolean;
  /** plan 351: the signatures (not to agents) */
  signatures?: Signature[];
  /**
   * plan 329 (revision 7): the written demo mailbox's revision a demo profile was seeded from, so the site's pictures
   * can refuse an older one; null elsewhere (and to agents)
   */
  demoCorpus?: string | null;
  /** plan 146: which of Dev mode's variables are set; null, and no section, outside a local build. Never a value. */
  devAi?: Record<DevAiProvider, boolean> | null;
  /** plan 297: the plan and whether Pro can be offered here (absent from an older backend: Free, no offer) */
  plan?: PlanState;
  /** plan 17: the quick filters this backend knows (absent from an older one: plan 15's unread, attachments, starred) */
  filters?: ListFilter[];
  version: string;
  /** plan 299: the backend's clock (what a search's relative dates count from), for an agent's "now" */
  now?: number;
}

/** What a browser mailbox can't afford to lose to storage eviction (re-syncable mail excluded), never a secret. */
/** A draft in an export (format 2): all of it; what it answers or forwards by Message-ID, which survives a re-sync. */
export interface ExportedAttachment {
  filename: string;
  mime: string;
  size: number;
  contentId?: string | null;
  chunks: string[];
}

export interface ExportedDraft {
  accountEmail: string | null;
  mode: DraftMode;
  to: DraftAddress[];
  cc: DraftAddress[];
  bcc: DraftAddress[];
  subject: string;
  subjectEdited: boolean;
  bodyText: string;
  /** plan 16: the written part as mail HTML ('' for a plain draft); bodyText is always its plain-text alternative */
  bodyHtml?: string;
  attachments?: ExportedAttachment[];
  quotedText: string;
  includeQuote: boolean;
  replyContext?: { subject: string; sourceAccountEmail: string | null; rfcMessageId: string | null } | null;
  inReplyTo: string | null;
  forwardOf: string | null;
  /** plan 545: source account email when a forward crosses accounts (`threadId === null`) */
  forwardOfAccountEmail?: string | null;
  uiState: "open" | "collapsed";
  updatedAt: number;
  /** plan 351: its own signature choice (absent or null: its account's default) */
  sendAs?: string | null;
  signature?: DraftSignature | null;
  forwardExcluded?: ForwardExcludedEntry[] | null;
}

export interface MailboxExport {
  format: "terno-export";
  /** 2: drafts carry their whole shape (1 had only recipients, subject and text) */
  version: 2 | 3;
  exportedAt: number;
  app: string;
  /** ids let an import map filters' account conditions to the same mailbox by address */
  accounts: { id?: number; email: string; kind: Account["kind"]; displayName: string }[];
  categories: Category[];
  filters: Filter[];
  /** plan 328: never this Mac's Contacts switch (per install); plans 423, 427, 454, 455, 530: nor the phone's row settings; plan 443: nor the sidebar's Accounts */
  settings: Omit<AppSettings, "phoneMailPush" | "devAi" | "contactPhotos" | "phonePreviewLines" | "phoneSenderLine" | "phoneListCards" | "phoneFunMode" | "phoneSwipeRight" | "phoneSwipeLeft" | "sidebarAccountsFolded" | "sidebarPinnedAccounts" | "calendarWorkHours" | "calendarDefaults" | "addAccountCalendar">;
  drafts: ExportedDraft[];
  /** plan 93 */
  snippets: Snippet[];
  /** plan 351: the signatures, the pictures they (and the drafts' own copies) name, and each account's defaults by address */
  signatures: Signature[];
  signatureImages: Record<string, { mime: string; data: string }>;
  signatureDefaults: { email: string; new: string | null; reply: string | null; aliases?: import("../types").AliasSignature[] }[];
  /** provider operations not yet done (sends included, with their message) */
  ops: { accountEmail: string | null; kind: string; state: string; createdAt: number; lastError: string | null; target: unknown; payload: unknown }[];
}

/** What app.import brought in (and what it left out, by name, with the reason). */
export interface ImportResult {
  categories: { added: number; merged: number };
  /** `turnedOff`, plan 426: filters that file into a category forwarded here, which came in turned off */
  filters: { added: number; existing: number; skipped: string[]; turnedOff?: string[] };
  drafts: number;
  /** plan 93: snippets added (one whose id or name is already here is kept as it is) */
  snippets: number;
  /** plan 351: signatures added (likewise) */
  signatures?: number;
  /** drafts and filters of mailboxes not connected here yet: they go in when those are connected */
  pending: { drafts: number; filters: number };
  /** the settings were applied (local mode and agent sending only ever become stricter) */
  settings: boolean;
  /** plan 426: the file's AI choice ran without a key (a custom endpoint, a local server) and wasn't this install's, so it wasn't applied */
  aiLeftOut?: boolean;
}

export const CATEGORIZE_SOURCES = ["picker", "dnd", "snackbar", "suggestion"] as const;
export type CategorizeSource = (typeof CATEGORIZE_SOURCES)[number];

export interface AddThreadsResult {
  added: number;
  /** threads that were not in the category before (undo removes exactly these) */
  addedIds: number[];
  /** undo handle (categorize.undo); null when nothing was added */
  batchId: number | null;
}

export interface OpInfo {
  nativeSmtp?: boolean;
  sentCopy?: import("../send-copy").SentCopyState;
  partialRecipients?: boolean;
  recipientOutcomeUnknown?: boolean;
  id: string;
  accountId: number;
  kind: string;
  state: OpState;
  attempts: number;
  lastError: string | null;
  /** lastError as a catalog message (when it is one of Terno's): the renderer shows it in the user's language */
  lastErrorI18n?: I18nRef;
  createdAt: number;
  /** English (agents, logs); the renderer shows summaryI18n */
  summary: string;
  summaryI18n?: I18nRef;
  /** plan 25: queued until its account signs in again */
  awaitingAuth?: true;
}

export const DRAFT_MODES = ["new", "reply", "replyAll", "forward"] as const;
export type DraftMode = (typeof DRAFT_MODES)[number];
/** a recipient of a draft; `auto` = filled in by Terno (reply/reply-all/forward), not typed */
export type DraftAddress = z.infer<typeof address> & { auto?: true };

/**
 * A draft (format 2): what the user writes (bodyText) is kept apart from the
 * quoted original (quotedText), joined only when sent, so a restore never
 * quotes twice. Format-1 drafts (before v9) carry everything in bodyText.
 */
export interface ReplyContext { subject: string; sourceId: number; sourceAccountId: number; rfcMessageId?: string | null; contextId?: string }

export interface Draft {
  id: number;
  /** Immutable target fence; empty/omitted only for drafts created before schema 20. */
  generation?: string;
  revision: number;
  format: 1 | 2;
  accountId: number;
  /** the conversation it belongs to (null: a new message, or its conversation is gone) */
  threadId: number | null;
  mode: DraftMode;
  to: DraftAddress[];
  cc: DraftAddress[];
  bcc: DraftAddress[];
  subject: string;
  subjectEdited: boolean;
  bodyText: string;
  /** plan 16: the written part as mail HTML ('' for a plain draft); bodyText is always its plain-text alternative */
  bodyHtml: string;
  attachments?: AttachmentRef[];
  quotedText: string;
  includeQuote: boolean;
  replyContext?: ReplyContext | null;
  inReplyToMessageId: number | null;
  forwardOfMessageId: number | null;
  showSourceContext?: boolean;
  presentationThreadId?: number | null;
  uiState: "open" | "collapsed";
  updatedAt: number;
  /** plan 210 (iteration 4): a forward that hands an item of What matters to its recipient (null: none) */
  handoff?: Handoff | null;
  sendAs?: string | null;
  /** plan 351: the draft's own signature choice; null follows its account's default */
  signature?: DraftSignature | null;
  /** plan 433: what its before-you-send line was told already (the app's composer only) */
  checks?: DraftChecks | null;
  /** plan 545: original forward parts the user removed (`null`: pre-migration legacy forward, fail closed) */
  forwardExcluded?: ForwardExcludedEntry[] | null;
}

export interface AiTestResult {
  ok: boolean;
  latencyMs: number;
  capabilities?: Capabilities;
  warning?: string;
  /** warning as a catalog message: the renderer shows it in the user's language */
  warningI18n?: I18nRef;
  /** message in English; i18n, when set, is what the renderer shows */
  error?: { kind: AiErrorKind; message: string; i18n?: I18nRef };
}

/** http(s) only; the network policy decides whether the host is reachable. */
const endpointUrl = z
  .string()
  .trim()
  .max(500)
  .url()
  .refine((u) => /^https?:\/\//i.test(u), "Must be an http(s) URL");
const aiTarget = z.object({
  provider: z.enum(AI_PROVIDER_IDS),
  baseURL: endpointUrl.optional(),
  preset: z.enum(COMPATIBLE_PRESETS).optional(),
});

/** plan 188: Undo send's windows (UNDO_SEND_SECONDS) */
const undoSendSeconds = z.union([z.literal(5), z.literal(10), z.literal(20), z.literal(30)]);

const settingsPatch = z.object({
  localMode: z.boolean().optional(),
  theme: z.enum(["system", "light", "dark"]).optional(),
  design: z.enum(DESIGN_IDS).optional(),
  lightTheme: z.string().trim().min(1).max(60).optional(),
  darkTheme: z.string().trim().min(1).max(60).optional(),
  motionMs: z.union([z.literal(0), z.literal(50), z.literal(75), z.literal(100)]).optional(),
  previousLightTheme: z.string().trim().min(1).max(60).nullable().optional(),
  previousDarkTheme: z.string().trim().min(1).max(60).nullable().optional(),
  designPalettes: z.partialRecord(z.enum(DESIGN_IDS), z.object({ light: z.string().trim().min(1).max(60), dark: z.string().trim().min(1).max(60) }).strict()).optional(),
  // plan 248: or an installed family, `local:<name>`, a name and never CSS
  designFonts: z.partialRecord(z.enum(DESIGN_IDS), z.string().refine(isStyleFont, "not a font")).optional(),
  htmlMailAppearance: z.enum(["auto", "paper"]).optional(),
  customThemes: customThemesSchema.optional(),
  density: z.enum(["comfortable", "compact"]).optional(),
  layout: z.enum(["split", "list"]).optional(),
  previewLines: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  phonePreviewLines: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  phoneSenderLine: z.enum(PHONE_SENDER_LINES).optional(),
  phoneListCards: z.boolean().optional(),
  phoneFunMode: z.boolean().optional(),
  phoneSwipeRight: z.enum(PHONE_SWIPE_ACTS).optional(),
  phoneSwipeLeft: z.enum(PHONE_SWIPE_ACTS).optional(),
  remoteImages: z.enum(["ask", "always"]).optional(),
  devAi: z.boolean().optional(),
  ai: z
    .object({
      // JEV only picks among choices: it can't be the provider that writes
      provider: z.enum(AI_PROVIDER_IDS).refine((p) => p !== "jev").optional(),
      model: z.string().trim().max(200).optional(),
      baseURL: endpointUrl.nullable().optional(),
      preset: z.enum(COMPATIBLE_PRESETS).nullable().optional(),
      monthlyLimitUsd: z.number().min(0).max(100_000).optional(),
    })
    .strict()
    .optional(),
  /** plan 183: partial, merged onto the stored value */
  agents: z.object({ enabled: z.boolean().optional(), access: z.enum(AGENT_ACCESS).optional() }).strict().optional(),
  syncWindowDays: syncWindow.optional(),
  autoCategorize: z.enum(["off", "suggest", "auto"]).optional(),
  aiCategorize: z.boolean().optional(),
  aiCategorizeWidened: z.boolean().optional(),
  /** `enabledAt` is the backend's: the moment it went on */
  summaries: z.object({ enabled: z.boolean() }).strict().optional(),
  ask: z.object({ enabled: z.boolean() }).strict().optional(),
  /** `enabledAt` is the backend's */
  replies: z.object({ enabled: z.boolean() }).strict().optional(),
  today: z.object({ show: z.boolean().optional(), prepareAt: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional(), notify: z.boolean().optional(), digest: z.boolean().optional(), finished: z.boolean().optional() }).strict().optional(),
  followups: z.object({ enabled: z.boolean().optional(), nudgeAfterDays: z.union([z.literal(3), z.literal(5), z.literal(7), z.literal(14)]).optional() }).strict().optional(),
  /** `enabledAt` is the backend's */
  dated: z.object({ enabled: z.boolean().optional() }).strict().optional(),
  errorReports: z.enum(["ask", "always", "never"]).optional(),
  language: z.enum(LANGUAGE_SETTINGS).optional(),
  undoSend: z.boolean().optional(),
  undoSendSeconds: undoSendSeconds.optional(),
  characterKeys: z.boolean().optional(),
  sendSound: z.boolean().optional(),
  uiSounds: z.boolean().optional(),
  hideAi: z.boolean().optional(),
  tips: z.boolean().optional(),
  senderIcons: z.boolean().optional(),
  /** plan 328: only ever off here; on is `contactPhotos.enable`, which asks macOS first */
  contactPhotos: z.literal(false).optional(),
  dockBadge: z.boolean().optional(),
  calendarEnabled: z.boolean().optional(),
  addAccountCalendar: z.boolean().optional(),
  calendarDefaults: z.object({
    calendarId: id.nullable().optional(),
    duration: z.number().int().min(15).max(240).multipleOf(15).optional(),
    reminder: z.number().int().min(0).max(1440).nullable().optional(),
    weekStart: z.union([z.literal(0), z.literal(1)]).nullable().optional(),
    zone: z.string().max(100).refine((v) => v === "UTC" || Intl.supportedValuesOf("timeZone").includes(v)).nullable().optional(),
  }).strict().optional(),
  calendarWorkHours: z.object({
    enabled: z.boolean().optional(),
    day: z.object({
      index: z.number().int().min(0).max(6),
      enabled: z.boolean().optional(),
      start: z.number().int().min(0).max(1410).multipleOf(30).optional(),
      end: z.number().int().min(30).max(1440).multipleOf(30).optional(),
    }).strict().optional(),
  }).strict().optional(),
  // null only puts the question back (tests; nothing in the app asks for it)
  firstScreen: z.enum(["inbox", "whatMatters"]).nullable().optional(),
  keepInboxCount: z.boolean().optional(),
  accountCounts: z.boolean().optional(),
  useSpaces: z.boolean().optional(),
  notifications: z.boolean().optional(),
  notificationPreview: z.boolean().optional(),
  phoneMailPush: z.boolean().optional(),
  sidebarAccountsFolded: z.boolean().optional(),
  sidebarPinnedAccounts: z.array(z.number().int().positive()).max(SIDEBAR_PINNED_MAX).optional(),
  // plan 456: written whole only by an import or another device (the app pins one person at a time, people.pin); kept
  // through the one normalizer (valid addresses, one per person, at most PEOPLE_PINNED_MAX)
  peoplePinned: z
    .array(z.unknown())
    .max(PEOPLE_PINNED_MAX * 4)
    .transform((v) => peoplePins(v)!)
    .optional(),
});
export type SettingsPatch = z.output<typeof settingsPatch>;
export { settingsPatch as settingsPatchSchema, draftAddress as draftAddressSchema };

/** A color as sent or imported: a retired one (an older backup, client or agent) as its successor (plan 194) */
const categoryColorSchema = z.preprocess((v) => (typeof v === "string" && Object.hasOwn(RETIRED_COLORS, v) ? RETIRED_COLORS[v] : v), z.enum(CATEGORY_COLORS));

/** What an import reads of each item; items are validated one by one on the backend, in time slices (a bad one is skipped). */
// plan 116: `forward` (its trigger) comes in turned off: an import never sends mail elsewhere until the user says so
export const exportCategorySchema = z.object({ id, name: z.string().trim().min(1).max(60), color: categoryColorSchema, position: z.number().int().optional(), autoApply: z.boolean().optional(), showInInbox: z.boolean().optional(), forward: z.object({ addresses: z.array(address).min(1).refine((list) => JSON.stringify(list).length <= FORWARD_ADDRESSES_MAX_CHARS), enabled: z.boolean() }).optional(), aiNote: z.string().trim().max(CATEGORY_AI_NOTE_MAX).optional().catch(undefined) });
// plan 319: a note that doesn't read (too long, not text) is left out, never the category with it
// plan 90: `auto` absent (an older export) means the user's
export const exportFilterSchema = z.object({ name: z.string().trim().min(1).max(120), enabled: z.boolean(), source: z.enum(["manual", "ai", "learned"]), auto: z.boolean().optional(), rule: filterRuleSchema });
export const exportedAttachmentSchema = z.object({
  filename: z.string().min(1).max(180), mime: z.string().max(120), size: z.number().int().min(0).max(18 * 1024 * 1024), contentId: z.string().max(300).nullable().optional(), chunks: z.array(z.string().max(65536)).max(384),
}).strict();
export const exportDraftSchema = z.object({
  accountEmail: z.string().max(320).nullable(),
  // format 2 (format 1 had only recipients, subject and text: those import as new messages)
  mode: z.enum(DRAFT_MODES).default("new"),
  to: z.unknown(),
  cc: z.unknown(),
  bcc: z.unknown().optional(),
  subject: z.string().max(998),
  subjectEdited: z.boolean().default(false),
  bodyText: z.string().max(5_000_000),
  // plan 16 (files from before carry none: plain drafts)
  bodyHtml: z.string().max(20_000_000).default(""),
  attachments: z.array(exportedAttachmentSchema).max(100).optional(),
  quotedText: z.string().max(5_000_000).default(""),
  includeQuote: z.boolean().default(false),
  replyContext: z.object({ subject: z.string().max(998), sourceAccountEmail: z.string().max(320).nullable(), rfcMessageId: z.string().min(1).max(1000).nullable() }).nullable().optional(),
  inReplyTo: z.string().max(1000).nullable().default(null),
  forwardOf: z.string().max(1000).nullable().default(null),
  forwardOfAccountEmail: z.string().max(320).nullable().optional(),
  uiState: z.enum(["open", "collapsed"]).default("open"),
  // plan 351 (files from before carry none: the account's default)
  signature: draftSignatureSchema.nullable().optional(),
  sendAs: senderRef.refine((s) => !isNativeRef(s) || s.startsWith("smtp:missing:")).nullable().optional(),
  forwardExcluded: forwardExcludedSchema.nullable().optional(),
});
export type ExportCategory = z.output<typeof exportCategorySchema>;
export type ExportFilter = z.output<typeof exportFilterSchema>;
export type ExportDraftItem = z.output<typeof exportDraftSchema>;

/** An export file (app.export) as app.import reads it: the envelope here; categories, filters and drafts item by item. */
const exportFile = z.object({
  // "unica-export": a file exported when the app was called Única
  format: z.enum(["terno-export", "unica-export"]),
  version: z.union([z.literal(1), z.literal(2), z.literal(3)]),
  accounts: z.array(z.object({ id: id.optional(), email: z.string().max(320), kind: z.string().max(20), displayName: z.string().max(300) })).max(1000).default([]),
  categories: z.array(z.unknown()).max(1000).default([]),
  filters: z.array(z.unknown()).max(5000).default([]),
  /** read field by field on import (each only if valid) */
  settings: z.unknown().optional(),
  drafts: z.array(z.unknown()).max(5000).default([]),
  /** plan 93 (files from before carry none) */
  snippets: z.array(z.unknown()).max(1000).default([]),
  /** plan 351 (likewise): checked item by item */
  signatures: z.array(z.unknown()).max(1000).default([]),
  signatureImages: z.record(z.string(), z.unknown()).optional(),
  signatureDefaults: z.array(z.unknown()).max(1000).default([]),
});
export type ExportFile = z.output<typeof exportFile>;

const categorizeScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sender"), email: z.string().trim().email().max(320) }),
  z.object({ kind: z.literal("subject"), email: z.string().trim().email().max(320), subject: z.string().min(1).max(500) }),
  z.object({ kind: z.literal("domain"), domain: z.string().trim().min(1).max(253) }),
  z.object({ kind: z.literal("list"), listId: z.string().trim().min(1).max(400) }),
  // plan 89: up to 6 words (the snackbar's), each a rule value; the sender optional
  z.object({ kind: z.literal("words"), terms: z.array(z.string().trim().min(1).max(100)).min(1).max(6), email: z.string().trim().email().max(320).nullable() }),
  z.object({ kind: z.literal("query"), query: z.string().trim().min(1).max(500) }),
]);

/** plan 68: an account's folder (its key: an IMAP path, a Gmail label id) */
const folderKey = z.string().min(1).max(1000);
/** plan 107: a folder's new name as typed (one level; the backend checks the server's rules) */
const folderName = z.string().trim().min(1).max(FOLDER_NAME_MAX);
/** plan 107: an account's own folder (`folder`) or one of its standard rows (`view`), exactly one */
const folderTarget = z.object({ accountId: id, folder: folderKey.nullable(), view: z.enum(FOLDER_VIEWS).nullable() });
/** exactly one of the two (said in the user's language when it's checked, like tabScope) */
const oneTarget = (f: { folder: string | null; view: string | null }, ctx: z.RefinementCtx) => {
  if ((f.folder === null) === (f.view === null)) ctx.addIssue({ code: "custom", path: ["folder"], message: t("errors.folder.target") });
};
/** A folder is an account's, alone: no category or review with it, its view "all" (no trash, no spam) */
const folderScope = <T extends { view?: string; accountId?: number; categoryId?: number; folder?: string }>(p: T, ctx: z.RefinementCtx) => {
  if (p.folder === undefined) return;
  if (p.accountId === undefined) ctx.addIssue({ code: "custom", path: ["folder"], message: t("errors.folder.needsAccount") });
  if (p.categoryId !== undefined) ctx.addIssue({ code: "custom", path: ["folder"], message: t("errors.folder.noCategory") });
  if (p.view !== undefined && p.view !== "all") ctx.addIssue({ code: "custom", path: ["view"], message: t("errors.folder.allView") });
};
/**
 * plan 86: a Gmail tab is an Inbox's, alone (no folder or category with it); plan 419: without an account it's every
 * account's in scope that has it and separates tabs. Plan 419: a part is the Inbox's alone (no folder or category); plan
 * 439: a tab takes only the main part (the tab less its newsletters, the phone's Promotions), Newsletters and All hold
 * every tab already.
 */
const tabScope = <T extends { view?: string; accountId?: number; categoryId?: number; folder?: string; tab?: string; part?: string }>(p: T, ctx: z.RefinementCtx) => {
  folderScope(p, ctx);
  if (p.part !== undefined && (p.view !== "inbox" || p.folder !== undefined || p.categoryId !== undefined)) ctx.addIssue({ code: "custom", path: ["part"], message: t("errors.part.alone") });
  else if (p.part !== undefined && p.part !== "main" && p.tab !== undefined) ctx.addIssue({ code: "custom", path: ["part"], message: t("errors.part.tab") });
  if (p.tab === undefined) return;
  if (p.categoryId !== undefined || p.folder !== undefined) ctx.addIssue({ code: "custom", path: ["tab"], message: t("errors.tab.alone") });
  if (p.view !== undefined && p.view !== "inbox") ctx.addIssue({ code: "custom", path: ["view"], message: t("errors.tab.inboxView") });
};

/** Every thread of a view (account/category optional) or of a search: "select all N" acts on it on the backend. `filter`: the list's quick filter (`unreadOnly`: plan 12's name for "unread", still accepted). */
/** plan 326: a space's accounts (`accountScope`: with accountId, its intersection; empty, none) */
const spaceAccounts = z.array(id).max(SPACE_ACCOUNTS_MAX);
const spaceId = z.string().min(1).max(64);
/**
 * Strict (plan 419, Astra's code review 10): a key a scope doesn't know (a search's `part`, `tab` or `folder`) narrows
 * nothing, so it's refused rather than dropped: a dropped narrowing would act on everything the rest names.
 */
const threadScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("view"), view: z.enum(VIEWS), accountId: id.optional(), accounts: spaceAccounts.optional(), categoryId: id.optional(), folder: folderKey.optional(), tab: z.enum(TABS).optional(), /** plan 419: a part of the plain Inbox, as its list */ part: z.enum(INBOX_PARTS).optional(), unreadOnly: z.boolean().optional(), filter: z.enum(LIST_FILTERS).optional() }).strict().superRefine(tabScope),
  z.object({ kind: z.literal("search"), query: z.string().trim().min(1).max(2000), accountId: id.optional(), accounts: spaceAccounts.optional(), categoryId: id.optional(), unreadOnly: z.boolean().optional(), filter: z.enum(LIST_FILTERS).optional() }).strict(),
]);
export type ThreadScope = z.output<typeof threadScope>;

/** Plan 63: mail like some threads (same sender, sender + subject, domain or list). */
const similarScope = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("sender"), email: z.string().trim().min(1).max(320) }),
  z.object({ kind: z.literal("subject"), email: z.string().trim().min(1).max(320), subject: z.string().min(1).max(500) }),
  z.object({ kind: z.literal("domain"), domain: z.string().trim().min(1).max(253) }),
  z.object({ kind: z.literal("list"), listId: z.string().trim().min(1).max(400) }),
]);
/** the filter's name in the user's language (the backend falls back to English) */
const filterName = z.string().trim().min(1).max(120).optional();

export const THREAD_ACTIONS = ["archive", "trash", "spam", "notSpam", "moveToInbox", "markRead", "markUnread", "star", "unstar", "toPrimary", "toPromotions", "toSocial", "toUpdates", "toForums", "toNoCategory", "toOther"] as const;
const jobId = z.string().min(1).max(64);

const imapServer = z.object({
  host: z.string().min(1).max(255),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
  user: z.string().min(1).max(320),
});

const senderTest = z.object({
  id, requestId: z.string().uuid(), email: address.shape.email, name: z.string().trim().max(200).regex(/^[^\p{Cc}\p{Cf}]*$/u),
});
export const smtpLogin = z.object({
  host: z.string().trim().min(1).max(253).regex(/^[\w.-]+$/),
  port: imapServer.shape.port, secure: z.boolean(),
  user: z.string().trim().min(1).max(320).regex(/^[^\p{Cc}]+$/u), password: z.string().min(1).max(1000).regex(/^[^\0\r\n]+$/),
}).strict();

const reminderSchema = z.object({ threadId: id, dueAt: z.number().int().positive(), kind: z.enum(REMINDER_KINDS), setAt: z.number().int().nonnegative() });

/** Plan 87: a reminder as the renderer sees it; `due`: its time came (by the backend's clock) */
export type ReminderInfo = Reminder & { due: boolean };
export interface RemindersSnapshot {
  reminders: ReminderInfo[];
}

const pinSchema = z.object({ threadId: id, pinnedAt: z.number().int().nonnegative() });

/** Plan 179: every pin, as the windows hear of them */
export interface PinsSnapshot {
  pins: Pin[];
}

/** Plan 94: a scheduled send as the renderer sees it (who and what from its draft; `error`: why the last try didn't go) */
export interface ScheduledInfo {
  draftId: number;
  sendAt: number;
  accountId: number;
  threadId: number | null;
  mode: "new" | "reply" | "replyAll" | "forward";
  to: { name: string; email: string }[];
  subject: string;
  error: string | null;
  retryAt: number | null;
  /**
   * Plan 371: it sends from this Mac alone though the person has other devices (not shared: too large, or scheduled
   * before this Mac had them); absent when it's shared, or there are no other devices to say it of
   */
  here?: true;
  /** plan 371: the device that claimed it went quiet: this message may not have been sent */
  unsure?: true;
  /** plan 371 (Astra's review 3): cancelled here while Terno couldn't be reached; nothing sends it, and the draft comes back once the cancel is done */
  cancelling?: true;
  /** plan 435: it goes only if nobody replies first */
  unlessReply?: true;
  /** plan 435: its time came and it waits for its account's mail to be checked first (never sent on what was known before) */
  checking?: true;
  /**
   * plan 449 (Codex 5): shared, and changed here since the server last took it (a new time made offline): until it does,
   * another device may still send the time it has
   */
  publishing?: true;
}
/** Plan 371: a send another device scheduled, kept here too (it may send from here at its time); it can be cancelled, never edited */
export interface ScheduledElsewhere {
  sendId: string;
  sendAt: number;
  accountId: number;
  to: { name: string; email: string }[];
  subject: string;
  /** the device that claimed it went quiet: this message may not have been sent */
  unsure?: true;
  /** plan 435: it goes only if nobody replies first */
  unlessReply?: true;
}
/** Plan 94: a scheduled send that couldn't go and won't be tried again (its draft is a draft again), until the user saw it */
export interface ScheduledFailure {
  id: string;
  draftId: number;
  subject: string;
  message: string;
  at: number;
  /**
   * plan 435: not a failure but the condition's word: `replied`, someone (`who`: their name, else their address) replied
   * first, so it wasn't sent; `unchecked`, its account's mail couldn't be checked for a day, so it wasn't sent blind
   */
  kind?: "replied" | "unchecked";
  who?: string;
}
export interface ScheduledSnapshot {
  items: ScheduledInfo[];
  failed: ScheduledFailure[];
  /** plan 371: other devices' sends kept here, soonest first (absent: none) */
  elsewhere?: ScheduledElsewhere[];
}
/** Plan 182: a scheduled send (or Send's Undo window) went: the copy it was queued as */
export interface ScheduledSent {
  draftId: number;
  threadId: number;
  messageId: number;
}

function m<R>() {
  return <P extends z.ZodType>(params: P, options: { timeoutMs?: number } = {}) => ({
    params,
    timeoutMs: options.timeoutMs,
    __result: undefined as unknown as R,
  });
}

const empty = z.object({}).strict();
/** plan 320: a Terno account's address, typed by the person */
const proAddress = z.string().trim().max(320).refine(isValidEmail, "Invalid email address");
/** plan 287: People's filter (an empty `accounts` is every account) */
const peopleFilter = z
  .object({
    within: z.enum(PEOPLE_WITHIN).optional(),
    // (a custom range: real moments, in order; never with a period)
    range: z.object({ from: z.number().int().positive(), to: z.number().int().positive() }).refine((r) => r.from <= r.to).optional(),
    accounts: z.array(id).max(PEOPLE_FILTER_ACCOUNTS_MAX).optional(),
  })
  .refine((f) => !(f.within && f.range));

/** compose.send's parameters (plan 94's compose.schedule adds the moment and requires the draft); `withRecipient` refines each */
const composeSendFields = z.object({
  sendAs: senderRef.optional(),
  accountId: id,
  to: z.array(address).max(MAX_RECIPIENTS),
  cc: z.array(address).max(MAX_RECIPIENTS).default([]),
  bcc: z.array(address).max(MAX_RECIPIENTS).default([]),
  subject: z.string().max(998),
  // what was written, the signature and the quote (plan 16: an HTML alternative from the renderer only)
  bodyText: z.string().max(10_000_000),
  bodyHtml: z.string().max(25_000_000).optional(),
  inReplyToMessageId: id.optional(),
  forwardOfMessageId: id.optional(),
  draftId: id.optional(),
  draftGeneration: z.string().max(64).optional(),
  draftRevision: z.number().int().positive().optional(),
  attachments: attachmentRefs.optional(),
  /** plan 133 §8: the body as the user left it, before signature and quote: what provenance compares with what the model wrote (renderer only) */
  authoredText: z.string().max(10_000_000).optional(),
});
/** plan 392: somebody in To, Cc or Bcc (a Bcc-only message goes); zod 4 won't extend a refined object, so each method refines its own */
const withRecipient = <S extends z.ZodType<{ to: unknown[]; cc: unknown[]; bcc: unknown[] }>>(schema: S) => schema.refine(hasRecipient, { error: () => t("compose.noRecipient"), path: ["to"] });
const composeSend = withRecipient(composeSendFields);

const requestId = z.string().min(1).max(64);
const writingInstructions = z.string().max(WRITING_INSTRUCTIONS_MAX);
const scopeKeyParam = z.string().min(1).max(400);
const profileLanguage = z.string().max(8);

export const contract = {
  "app.bootstrap": m<Bootstrap>()(empty),
  /** plan 297: opens Pro's checkout in the browser from an explicit click; refused unless the offer applies (rev. 9) */
  "plan.checkout": m<{ ok: true }>()(
    z.object({ /** plan 307: monthly unless said */ interval: z.enum(["month", "year"]).optional(), /** plan 308: the plan (Pro unless said) */ tier: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/).optional(), /** plan 308: the plans' revision the window showed */ revision: z.number().int().nonnegative().optional(), /** and the price it showed for them */ price: z.object({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) }).optional() }).strict(),
    { timeoutMs: 60_000 },
  ),
  /**
   * Plan 372: Get Pro on the iPhone, before StoreKit's sheet: a purchase made on Terno's server and kept here, its token
   * for StoreKit's appAccountToken; refused unless the offer applies, never in a demo
   */
  "plan.applePrepare": m<ApplePurchase>()(z.object({ /** plan 461: monthly unless said, each its own App Store product */ interval: z.enum(["month", "year"]).optional() }).strict(), { timeoutMs: 30_000 }),
  /** plan 372: an App Store transaction (StoreKit's signed JWS) sent to Terno's server; StoreKit finishes it on a final answer */
  "plan.appleSubmit": m<AppleSubmitResult>()(z.object({ jws: z.string().max(32_768).regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/), /** Restore Purchases */ restore: z.boolean().optional() }).strict(), { timeoutMs: 60_000 }),
  /** plan 308: Terno's plans, read from its server when a Pro screen opens (at most hourly); the windows hear a change */
  "plan.catalog": m<PlanState>()(empty, { timeoutMs: 30_000 }),
  /** plan 308: Upgrade: the subscription moved to a higher plan (the difference charged now, said before the click) */
  "plan.change": m<PlanState>()(
    // the plans' revision and the interval whose price the window showed: the server refuses anything else before charging
    z.object({ tier: z.string().regex(/^[a-z][a-z0-9_]{0,31}$/), revision: z.number().int().nonnegative(), interval: z.enum(["month", "year"]), price: z.object({ amount: z.number().nonnegative(), currency: z.string().regex(/^[A-Z]{3}$/) }).optional() }).strict(),
    { timeoutMs: 60_000 },
  ),
  /** plan 308: the upgrade prompt's ×: away for a month */
  "plan.dismissHint": m<PlanState>()(empty),
  /** plan 298: asks Terno's server how this install's purchase stands (a checkout opened: paid yet?) */
  "plan.claimStatus": m<PlanState>()(empty),
  /**
   * plan 298: a 6-digit code to the Terno account's address, to confirm it's them (a paid purchase, or a restore). Plan
   * 320 §3.4: the owner's address unless another is given (a Terno account whose mailbox isn't on this Mac). `device`:
   * the send asked a code join too (the one-code design, A), so the 8 digits another device shows sign in as well
   */
  "plan.sendCode": m<{ email: string; device?: true }>()(z.object({ email: proAddress.optional() }).strict()),
  /** plan 298: the code: signs in to that Terno account (the address it was sent to), moves a paid purchase to it, and fetches Pro */
  "plan.verifyCode": m<PlanState>()(z.object({ code: z.string().regex(/^\d{6}$/), email: proAddress.optional() }).strict(), { timeoutMs: 60_000 }),
  /**
   * plan 320, the one-code design (A): after a code was sent to another address, the 8 digits another device of that
   * account shows: this Mac joins its devices and is signed in to it by that device's word (no email code)
   */
  "plan.deviceCode": m<PlanState>()(z.object({ code: z.string().regex(PAIR_CODE_RE) }).strict(), { timeoutMs: 6 * 60_000 }),
  /** plan 320 §3.5: Sign out of Terno: this Mac leaves the Terno account (and unpairs); its mail and purchases stay */
  "plan.signOut": m<PlanState>()(empty, { timeoutMs: 30_000 }),
  /** plan 304: watch the owner's mailbox for the code just sent; it arrives as the `proCode` event, to this window only */
  "plan.watchCode": m<{ watching: boolean }>()(empty),
  /** plan 304: this window's code field went away: its watch ends */
  "plan.stopCodeWatch": m<{ ok: true }>()(empty),
  /** plan 298: opens the subscription's page (Creem's portal) in the browser */
  "plan.portal": m<{ ok: true }>()(empty),
  /** plan 298: asks Terno's server for the linked account's Pro again (and a pending purchase's state) */
  "plan.refresh": m<PlanState>()(empty),
  /** plan 298 rev. 7: Use Terno AI: the user's yes (or no) to Pro's AI going through Terno's relay */
  "plan.consentAi": m<PlanState>()(z.object({ consent: z.boolean() }).strict()),
  /** plan 344: the welcome to Pro was seen (the `welcome` it showed) */
  "plan.welcomeSeen": m<PlanState>()(z.object({ at: z.number().int().nonnegative() }).strict()),
  /**
   * Plan 320 §3.5, §4.3–4.4: Settings → My Account → Devices. Never an agent's (none is in AGENT_METHODS). `devices.state`
   * is Devices opening: when this Mac is paired or Pro is signed in, the server's list is read and records are pulled.
   */
  "devices.state": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** plan 320 §4.7 item 7: where this Mac stands as last published, with no request (a window opening: the notices) */
  "devices.current": m<DevicesState>()(empty),
  /**
   * Start over's confirm (plan 348's code review, A15): the account's devices as the server lists them now, or the refusal
   * (unreachable, a code to the account first: `STEP_UP` in details), never an older list
   */
  "devices.list": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** the opener's Cancel, or the joiner's: this Mac's side of the pairing ends (its code is spent) */
  "devices.cancelPairing": m<DevicesState>()(empty),
  /** §4.7 item 5: this Mac's code-mode join, the code shown on the other device; resolves once this Mac is added */
  "devices.enterCode": m<DevicesState>()(z.object({ code: z.string().regex(PAIR_CODE_RE) }).strict(), { timeoutMs: 6 * 60_000 }),
  /** §4.7: "Use a code instead" while this Mac waits for its other devices */
  "devices.useCode": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** §4.7: "Try again" after this Mac's join ran out */
  "devices.joinAgain": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** §4.7 item 5: "Show code here", for the joining device whose code another device shows */
  "devices.showCodeHere": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** §4.7 item 7: "That's not me" on the code prompt: the join ends */
  "devices.notMe": m<DevicesState>()(empty, { timeoutMs: 30_000 }),
  /** §4.7 item 7: the "{device} was added" notice dismissed */
  "devices.dismissAdded": m<DevicesState>()(z.object({ installId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/) }).strict()),
  /** §4.7 items 5 and 7 (the code review, G12): "Terno couldn't confirm" or "The code is showing on {device}" dismissed */
  "devices.dismissNotice": m<DevicesState>()(z.object({ notice: z.enum(["suspected", "codeShownOn"]) }).strict()),
  /** step-up: a sign-in code to the Terno account's address (Remove, Start over and the first Add need one) */
  "devices.sendCode": m<{ email: string }>()(empty, { timeoutMs: 30_000 }),
  /** step-up: the code, verified for this session (no new session: Pro and AI work go on) */
  "devices.verifyCode": m<DevicesState>()(z.object({ code: z.string().regex(/^\d{6}$/) }).strict(), { timeoutMs: 30_000 }),
  /** Remove another device; `lostOrStolen` also changes the key (the others pair again) */
  "devices.remove": m<DevicesState>()(z.object({ installId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/), lostOrStolen: z.boolean() }).strict(), { timeoutMs: 60_000 }),
  /** Start over: a new key with this Mac alone (a member, or a non-member with step-up) */
  "devices.startOver": m<DevicesState>()(empty, { timeoutMs: 60_000 }),
  /** "Share AI work between devices" or "Sync settings, categories and filters", this Mac only */
  "devices.setSwitch": m<DevicesState>()(z.object({ switch: z.enum(["shareAiWork", "syncSettings"]), on: z.boolean() }).strict()),
  /** "Use this Mac's settings instead": the values this Mac had before it first took the account's, put back and pushed */
  "devices.restoreOwnSettings": m<DevicesState>()(empty, { timeoutMs: 60_000 }),
  /** after a failed try (§4.3 step 7), with step-up: every other session of the Terno account ends */
  "devices.signOutOthers": m<{ ended: number }>()(empty, { timeoutMs: 30_000 }),
  /** plan 345: Dev Stuff's simulated purchase: this Mac's newest checkout paid at the dev run's stand-in, then asked about */
  "dev.simulatePayment": m<PlanState>()(z.object({}).strict()),
  /** plan 345: whether this run's Pro server is its local stand-in (a purchase can be simulated) */
  "dev.standIn": m<{ on: boolean }>()(z.object({}).strict()),
  /** plan 116: the windows' language (what a forward is written in while the setting follows the system) */
  "app.locale": m<{ ok: true }>()(z.object({ locale: z.enum(LOCALE_IDS) }).strict()),
  "app.export": m<MailboxExport>()(empty),
  /**
   * Brings an export back: categories merged by name, filters (categories and
   * accounts remapped; ones naming a mailbox that isn't here are left out),
   * drafts of mailboxes that are here, and settings without secrets. Local
   * mode and agent sending only become stricter.
   */
  "app.import": m<ImportResult>()(z.object({ data: exportFile }), { timeoutMs: 120_000 }),

  "threads.list": m<ThreadPage>()(
    z.object({
      view: z.enum(VIEWS),
      accountId: id.optional(),
      accounts: spaceAccounts.optional(),
      categoryId: id.optional(),
      /** plan 68: one of the account's own folders (with accountId, view "all") */
      folder: folderKey.optional(),
      /** plan 86: a Gmail tab of the account's Inbox (view "inbox"); plan 419: without accountId, every account's in scope that separates tabs */
      tab: z.enum(TABS).optional(),
      /** plan 419: a part of the Inbox (view "inbox", no folder or category): the phone's pills; absent, the plain Inbox. Plan 439: with a tab, only "main" (the tab less its newsletters) */
      part: z.enum(INBOX_PARTS).optional(),
      /** the unread filter: threads with something unread only (plan 12; `filter: "unread"` since plan 15) */
      unreadOnly: z.boolean().optional(),
      /** the quick filter: unread, with attachments or starred threads only */
      filter: z.enum(LIST_FILTERS).optional(),
      /** with a filter: the open and checked threads too, matching or not, while they are in the view (they stay put until the selection moves) */
      keepIds: z.array(id).max(500).optional(),
      cursor: cursor.optional(),
      limit: z.number().int().min(1).max(500).default(100),
    }).superRefine(tabScope),
  ),
  "threads.search": m<SearchPage>()(
    z.object({
      query: z.string().max(2000),
      accountId: id.optional(),
      accounts: spaceAccounts.optional(),
      categoryId: id.optional(),
      /** the unread filter, ANDed with the query (plan 12; `filter: "unread"` since plan 15) */
      unreadOnly: z.boolean().optional(),
      /** the quick filter, ANDed with the query */
      filter: z.enum(LIST_FILTERS).optional(),
      cursor: searchCursor.optional(),
      limit: z.number().int().min(1).max(500).default(100),
    }),
  ),
  /**
   * plan 158: for results whose row doesn't show why they matched, the sentence that does; a few at a time, the rows on
   * screen. Plan 331: the palette's found mail asks on a lane of its own, so it never cuts the list's ask short.
   */
  "threads.excerpts": m<{ excerpts: { threadId: number; text: string }[] }>()(z.object({ query: z.string().max(2000), threadIds: z.array(id).max(10), lane: z.literal("palette").optional() })),
  "threads.get": m<ThreadDetail>()(z.object({ threadId: id, bodyFormat: z.literal("parts").optional() })),
  /** Plan 201: the message a link names (its canonical Message-ID), in the conversation it's in now; null: not here. */
  "links.resolve": m<{ threadId: number; messageId: number } | null>()(z.object({ id: z.string().min(1).max(MESSAGE_ID_MAX) })),
  /** Plan 201: the ids links name, for conversations (their newest message) and messages; one without a Message-ID is left out. */
  "links.of": m<{ threads: Record<number, string>; messages: Record<number, string> }>()(z.object({ threadIds: z.array(id).max(100).default([]), messageIds: z.array(id).max(100).default([]) })),
  "threads.bodyPart": m<string>()(z.object({ accountId: id, messageId: id, version: z.string().min(1).max(100), field: z.enum(["text", "html"]), ordinal: z.number().int().min(0) })),
  "reader.hydrate": m<{ changed: boolean; unavailable?: true }>()(z.object({ threadId: id, messageId: id })),
  /**
   * Plan 272: Show original. Reads the message's source from its server (the message must be in that conversation)
   * and keeps it for its download, by this client and its `requestId`, until `reader.originalClose`, two minutes
   * untouched or a third original. Renderer only.
   */
  "reader.original": m<OriginalResult>()(z.object({ threadId: id, messageId: id, requestId }), { timeoutMs: 180_000 }),
  /** Plan 272: a piece of a kept original (ORIGINAL_PIECE bytes, base64); NOT_FOUND once it went */
  "reader.originalPiece": m<{ dataBase64: string }>()(z.object({ requestId, index: z.number().int().min(0).max(Math.ceil(MAX_INCOMING_MIME_BYTES / ORIGINAL_PIECE)) })),
  /** Plan 272: the view went: a read in flight stops, kept bytes go */
  "reader.originalClose": m<{ ok: true }>()(z.object({ requestId })),
  /** `undoId` (null when nothing changed) puts back exactly the messages it changed (threads.undo) */
  "threads.act": m<{ affected: number; undoId: number | null }>()(
    z.object({
      threadIds: ids,
      action: z.enum(THREAD_ACTIONS),
    }),
  ),
  /** How many threads a scope holds (the "select all N" banner); capped like the scope actions. */
  "threads.scopeCount": m<{ count: number; capped: boolean }>()(z.object({ scope: threadScope })),
  /**
   * An action on every thread of a scope, resolved once and applied in time
   * slices (one transaction and one op per account each), with `bulkProgress`
   * events for `jobId`. Never a learning signal. `undoId` (null when nothing
   * changed) puts back exactly the messages it changed (threads.undo).
   */
  "threads.actScope": m<{ undoId: number | null; affected: number; total: number }>()(
    z.object({ scope: threadScope, action: z.enum(THREAD_ACTIONS), jobId: jobId.optional() }).strict(),
    { timeoutMs: 300_000 },
  ),
  /**
   * Plan 275: Focused Inbox's sender override for an Outlook account's conversations: moves them now (to the Inbox, or to
   * Other) and asks Outlook to sort that sender's future mail the same way. `threads.undo` takes back both.
   */
  "threads.classifySender": m<{ undoId: number; affected: number }>()(
    z.object({ threadIds: z.array(id).min(1).max(500), address: z.string().max(320).refine(isValidEmail, "Invalid email address"), as: z.enum(["focused", "other"]) }),
  ),
  /** Takes an action back (threads.act or actScope): each message it changed returns to its previous read, star and place. Once. */
  "threads.undo": m<{ restored: number }>()(z.object({ undoId: id, jobId: jobId.optional() }), { timeoutMs: 300_000 }),

  /** plan 87: every reminder (answered "noReply" ones end first) */
  "reminders.list": m<RemindersSnapshot>()(empty),
  /** plan 87: the same reminder on these threads, replacing theirs; refused past REMINDERS_MAX. `rows`: what it set; `replaced`: what they had (Undo) */
  "reminders.set": m<{ rows: Reminder[]; replaced: Reminder[] }>()(
    z.object({ threadIds: z.array(id).min(1).max(REMINDERS_MAX), dueAt: z.number().int().positive(), kind: z.enum(REMINDER_KINDS) }),
  ),
  /** plan 87: removes these threads' reminders (`dueOnly`: only those due now; `exact`: only if still exactly these: an open ends the one it saw); what it removed */
  "reminders.clear": m<{ cleared: Reminder[] }>()(
    z.object({ threadIds: z.array(id).min(1).max(REMINDERS_MAX), dueOnly: z.boolean().optional(), exact: z.array(reminderSchema).max(REMINDERS_MAX).optional() }),
  ),
  /** plan 87: Undo: drops these rows if they are still exactly these, and puts those back */
  "reminders.restore": m<{ ok: true }>()(z.object({ drop: z.array(reminderSchema).max(REMINDERS_MAX), put: z.array(reminderSchema).max(REMINDERS_MAX) })),
  /** plan 87: the reminders' conversations, none in Trash or Spam. `dueOnly`: the due ones (newest due first, the Inbox's top); otherwise all (soonest first) */
  "reminders.threads": m<{ items: ThreadSummary[] }>()(z.object({ dueOnly: z.boolean(), accountId: id.optional(), accounts: spaceAccounts.optional() })),

  /** plan 179: every pinned conversation */
  "pins.list": m<PinsSnapshot>()(empty),
  /** plan 179: pins these (one already pinned keeps its pin); refused past PINS_MAX. `added`: what it pinned (Undo) */
  "pins.add": m<{ added: Pin[] }>()(z.object({ threadIds: z.array(id).min(1).max(PINS_MAX) })),
  /** plan 179: unpins these; what it removed (Undo) */
  "pins.remove": m<{ removed: Pin[] }>()(z.object({ threadIds: z.array(id).min(1).max(PINS_MAX) })),
  /** plan 179: Undo: drops these pins if they are still exactly these, and puts those back where nothing is pinned since */
  "pins.restore": m<{ ok: true }>()(z.object({ drop: z.array(pinSchema).max(PINS_MAX), put: z.array(pinSchema).max(PINS_MAX) })),
  /** plan 179: the pinned conversations, newest pin first, none in Trash or Spam (the Inbox's top) */
  "pins.threads": m<{ items: ThreadSummary[] }>()(z.object({ accountId: id.optional(), accounts: spaceAccounts.optional() })),

  /** Plan 93: snippets, by name. */
  "snippets.list": m<Snippet[]>()(empty),
  /**
   * Creates or updates one. `base` is the updatedAt the edit started from:
   * null creates it (or puts back a deleted one, its id kept); otherwise it
   * must still be the stored one (STALE: changed or deleted elsewhere).
   * `force` saves over whatever is there ("Keep mine").
   */
  "snippets.save": m<Snippet>()(snippetFieldsSchema.extend({ id: snippetIdSchema, base: z.number().int().min(0).nullable(), force: z.boolean().optional() })),
  "snippets.delete": m<{ ok: true }>()(z.object({ id: snippetIdSchema })),

  /** Plan 351: signatures, by name (every account's; each account names its defaults). */
  "signatures.list": m<Signature[]>()(empty),
  /** As snippets.save: `base` null creates (or puts back a deleted one), else must be the stored version; `force` saves over it. */
  /**
   * A new one becomes defaults (plan 504): `forAccount` (an import, one made from a draft) that address's, where empty;
   * else the only account's when it's the first, and with several accounts nobody's; `restore` (Undo of a delete) none
   * (Undo puts back its own).
   */
  "signatures.save": m<Signature>()(signatureFieldsSchema.extend({ id: signatureIdSchema, base: z.number().int().min(0).nullable(), force: z.boolean().optional(), restore: z.boolean().optional(), forAccount: id.optional(), forAlias: senderRef.optional() })),
  /** plan 504: picked in a draft from this address, which keeps it when it has no signature of its own */
  "signatures.use": m<{ ok: true }>()(z.object({ id: signatureIdSchema, accountId: id, sendAs: senderRef.nullable().optional() })),
  /** deletes it; the defaults it was, now none (Undo puts back those still empty) */
  "signatures.delete": m<{ cleared: { accountId: number; kind: "new" | "reply" }[] }>()(z.object({ id: signatureIdSchema })),
  /** keeps a picture (PNG, JPEG, GIF or WebP by its bytes, already prepared); its hash */
  "signatures.putImage": m<{ hash: string; mime: string }>()(z.object({ dataBase64: z.string().min(1).max(Math.ceil(SIGNATURE_IMAGE_MAX / 3) * 4 + 4) })),
  /** a picture's bytes; null when it isn't kept (any more) */
  "signatures.image": m<{ mime: string; dataBase64: string } | null>()(z.object({ hash: signatureImageHashSchema })),
  /** a picture as an attachment of this account's (content id terno-sig-<hash>@terno), for a draft about to go */
  "signatures.attach": m<AttachmentRef>()(z.object({ accountId: id, hash: signatureImageHashSchema })),
  /** the account's signature as its provider keeps it, with its pictures (Gmail only); null: it has none */
  "signatures.fetchFrom": m<{ html: string; images: { url: string; mime: string; dataBase64: string }[]; skipped: number } | null>()(z.object({ accountId: id, sendAs: senderRef.optional() }), { timeoutMs: 120_000 }),

  /** plan 475: the calendars and whether Calendar is on (off: an empty list) */
  "calendar.state": m<import("../calendar").CalendarState>()(z.object({})),
  /** plan 475: the instances overlapping [fromMs, toMs), from the visible calendars or those given */
  "calendar.range": m<import("../calendar").CalendarInstance[]>()(z.object({ fromMs: z.number().int(), toMs: z.number().int(), calendarIds: z.array(id).optional(), includeProtection: z.boolean().optional() }).refine((r) => r.toMs > r.fromMs && r.toMs - r.fromMs <= CALENDAR_RANGE_MAX_MS)),
  /** plan 475: one event as the editor shows it (an occurrence's key: that occurrence of a series) */
  "calendar.event": m<import("../calendar").CalendarEventView | null>()(z.object({ id, occurrenceKey: z.string().max(64).optional() })),
  /** plan 475: makes an event, or changes one (a series: this occurrence or all of them); with the token its Undo takes */
  "calendar.save": m<{ event: import("../calendar").CalendarEventView; undo: string; /** a series: the occurrence saved from (or its first, made), in its new times */ occurrenceKey: string | null }>()(z.object({ id: id.optional(), occurrenceKey: z.string().max(64).optional(), scope: z.enum(["this", "future", "all"]).optional(), draft: calendarDraftSchema })),
  /** plan 475: deletes an event (a series: this occurrence or all of them); the token its Undo takes (null: nothing was there) */
  "calendar.delete": m<{ undo: string | null }>()(z.object({ id, occurrenceKey: z.string().max(64).optional(), scope: z.enum(["this", "future", "all"]).optional() })),
  /**
   * plan 475 stage 6: tells an event's guests: its invitations or an update (a CANCEL to anyone taken off), or with
   * `cancel` its cancellation, and then deletes it. How many messages were queued.
   */
  "calendar.tellGuests": m<{ sent: number }>()(z.object({ id, cancel: z.boolean().optional(), revision: z.string().max(64).optional() })),
  /** plan 475: a save or delete taken back exactly (the event and its occurrences as they were); false: too old to take back */
  "calendar.undo": m<boolean>()(z.object({ token: z.string().min(1).max(64) })),
  "calendar.editingCalendars": m<{ ok: true }>()(z.object({ ids: z.array(id) })),
  "calendar.createCalendar": m<{ refreshed: boolean }>()(z.object({ id, key: z.string().min(1), name: z.string().trim().min(1).max(200) }), { timeoutMs: 120_000 }),
  "calendar.deleteCalendar": m<{ refreshed: boolean }>()(z.object({ id, key: z.string().min(1), name: z.string().min(1) }), { timeoutMs: 120_000 }),
  /** Show one calendar, one account, or all of the listed calendars when only is null. */
  "calendar.setVisibility": m<{ ok: true }>()(z.object({ ids: z.array(id).min(1), only: z.union([id, z.object({ accountId: id }), z.object({ ids: z.array(id).min(1).max(512) })]).nullable() })),
  /** plan 534: the calendars a window shows, in their new order; their accounts take that order everywhere */
  "calendar.reorder": m<{ ok: true }>()(z.object({ ids: z.array(id).min(1).max(1000) })),
  /** plan 475: a calendar's name, color or whether it shows */
  "calendar.updateCalendar": m<import("../calendar").CalendarInfo>()(z.object({ id, name: z.string().trim().min(1).max(200).optional(), color: z.string().max(32).nullable().optional(), visible: z.boolean().optional() })),
  /** plan 475: an .ics file's events added to a calendar (bounded); what was added and skipped */
  "calendar.import": m<{ added: number; skipped: number }>()(z.object({ calendarId: id, ics: z.string().max(5 * 1024 * 1024) }), { timeoutMs: 60_000 }),
  /** plan 475: a message's calendar file added to the account's own calendar (else the first that takes events) */
  "calendar.importFile": m<{ added: number; skipped: number; calendar: string }>()(assetRequest, { timeoutMs: 60_000 }),
  /** plan 475: an event as an .ics file */
  "calendar.subscribe": m<{ ok: true }>()(z.object({ parentId: id, url: z.string().trim().max(2048) }), { timeoutMs: 60_000 }),
  "calendar.refreshFeed": m<{ ok: true }>()(z.object({ id }), { timeoutMs: 60_000 }),
  "calendar.schedules": m<import("../calendar").CalendarSchedules>()(z.object({ calendarId: id, addresses: z.array(z.string().trim().email().max(320)).min(1).max(20), startMs: z.number().int(), endMs: z.number().int() }).refine((r) => r.endMs > r.startMs && r.endMs - r.startMs <= 7 * 86400000), { timeoutMs: 60_000 }),
  "calendar.protect": m<{ ok: true }>()(z.object({
    id, calendarId: id, startMs: z.number().int(), endMs: z.number().int(), status: z.enum(["focus", "away"]), decline: z.boolean(),
  }), { timeoutMs: 90_000 }),
  "calendar.organize": m<{ ok: true }>()(z.object({ id, revision: z.string().min(1).max(2048), moveTo: z.number().int().min(0).max(253402300799000).optional(), conference: z.boolean(), guests: z.array(z.string().trim().email().max(320)).max(19), room: z.string().trim().email().max(320).optional() }).refine((r) => r.conference || r.guests.length || r.room || r.moveTo !== undefined), { timeoutMs: 90_000 }),
  "calendar.history": m<import("../calendar").CalendarHistory>()(z.object({ continuation: z.string().max(128).optional(), ids: z.array(id).min(1).max(512), query: z.string().trim().min(1).max(256) }), { timeoutMs: 60_000 }),
  "calendar.exportCalendar": m<{ filename: string; ics: string }>()(z.object({ id, roster: z.union([z.boolean(), z.literal("public")]).optional() }), { timeoutMs: 60_000 }),
  "calendar.export": m<{ filename: string; ics: string; schedule?: { startMs: number; endMs: number; allDay: boolean; title: string; location: string | null; nonpublic: boolean }[] }>()(
    z.object({ id, schedule: z.object({ at: z.number().int().min(-8e15).max(8e15), locations: z.boolean() }).optional() }), { timeoutMs: 60_000 }),
  /**
   * plan 475 stages 2–3: shows a Google or Outlook account's calendars: one consent for its mail and calendar (the
   * browser), checked for what was granted. Refused: nothing changes but the record of it. The state after.
   */
  "calendar.connect": m<import("../calendar").CalendarState>()(z.object({ accountId: id }), { timeoutMs: 300_000 }),
  /** plan 475: stops showing an account's calendars here (they stay at Google or Microsoft); the state after */
  /** `kept`: events with changes that hadn't reached the provider, kept in a Terno calendar */
  "calendar.disconnect": m<{ state: import("../calendar").CalendarState; kept: number }>()(z.object({ accountId: id })),
  /** plan 475: this window shows Calendar now (or stopped): its connected calendars are kept up to date while it does */
  "calendar.showing": m<{ ok: true }>()(z.object({ showing: z.boolean() })),
  /**
   * plan 475: an event changed both here and in its provider's calendar: the user's edit sent over theirs, or theirs kept;
   * stage 5: a Terno event changed here and on another device: this device's version or the other's, everywhere
   */
  "calendar.resolve": m<{ ok: true }>()(z.object({ id, keep: z.enum(["mine", "theirs"]) })),
  /** plan 475: the connected calendars read now (the user asked) */
  "calendar.refresh": m<{ ok: true }>()(z.object({})),
  /** Plan 475 stage 5: the phone goes behind other apps: the alerts coming due, for its system to show (at most `max`) */
  "calendar.handOff": m<{ alerts: { id: string; at: number; notice: MailNotice }[] }>()(z.object({ max: z.number().int().min(1).max(64) })),
  /** Stage 5: the phone's system has these (each by its id and moment): they aren't said by the backend until taken back */
  "calendar.handed": m<{ ok: true }>()(z.object({ alerts: z.array(z.object({ id: z.string().max(200), at: z.number().int() })).max(64) })),
  /**
   * Stage 5: the phone is back: the alerts its system still held (`pending`, read at `at`) were taken away, and are the
   * backend's to say with the rest; those it showed are said
   */
  "calendar.takeBack": m<{ ok: true }>()(z.object({ at: z.number().int(), pending: z.array(z.string().max(200)).max(256) })),
  /** plan 475 stage 5: the Terno calendar's changes the server didn't take go again (Settings → Calendar's Try again) */
  "calendar.retrySync": m<{ ok: true }>()(z.object({})),

  /** plan 511: what a conversation arranges (a time offered, agreed, changed or called off); null: nothing, or Calendar is off. `accountIds`: the Space's, whose calendars are the only ones it speaks of */
  // `ai` (plan 514): one the rules can't settle is read by the user's AI first; `early` (plan 519): live mail just arrived,
  // read by the AI in the background when it's someone's new message the rules can't settle, so it's there when opened
  "scheduling.read": m<import("../scheduling").SchedulingRead>()(z.object({ threadId: id, zone: z.string().min(1).max(64), weekStartsOn: z.union([z.literal(0), z.literal(1)]).optional(), accountIds: z.array(id).max(200).optional(), ai: z.boolean().optional(), early: z.literal(true).optional() })),

  /** plan 464: a conversation's invitation cards (agents only with Calendar on) */
  "invitations.read": m<import("../invitations").InvitationView[]>()(z.object({ threadId: id })),
  /** plan 464: answers one by email or through the provider, only as the card showed it (STALE when it changed); the card as it is now */
  "invitations.answer": m<import("../invitations").InvitationResult>()(
    z.object({
      threadId: id,
      messageId: id,
      attachmentId: id,
      uid: z.string().min(1).max(1024),
      recurrenceId: z.string().max(1024).nullable(),
      sequence: z.number().int().min(0).max(999_999_999),
      stamp: z.string().max(32),
      expectedRevision: z.string().length(16).optional(),
      answer: z.enum(["accepted", "tentative", "declined"]),
    }),
    { timeoutMs: 30_000 },
  ),

  /** plan 96: what Unsubscribe would do for this conversation; null: nothing found (no menu item) */
  "unsubscribe.find": m<import("../unsubscribe").UnsubscribeOffer | null>()(z.object({ threadId: id })),
  /** plan 96: does what `find` offered, only if the conversation still offers exactly that */
  "unsubscribe.run": m<import("../unsubscribe").UnsubscribeOutcome>()(
    z.object({ threadId: id, messageId: id, method: z.enum(UNSUBSCRIBE_METHODS), target: z.string().min(1).max(400) }),
    { timeoutMs: 30_000 },
  ),

  /** Plan 63: what these threads share, each scope with how many threads it would move now (targets still in place included; ≤ 200 targets, else nothing). */
  /** Plan 91: the offers after an action (archive, trash, spam, or a move to a category), and whether the targets' senders are automated. */
  "offers.forAction": m<SimilarOffers & { automated: boolean }>()(
    z.object({ threadIds: z.array(id).min(1).max(200), action: z.union([z.enum(SIMILAR_ACTIONS), z.object({ category: id }), z.object({ accountId: id, folder: folderKey })]) }),
  ),
  "similar.offers": m<SimilarOffers>()(z.object({ threadIds: z.array(id).min(1).max(200), action: z.enum(SIMILAR_ACTIONS) })),
  /**
   * Archives, deletes or spams a scope (resolved once, sliced, with progress) plus the
   * targets still in place; starred and replied threads are skipped unless targeted.
   * Spam also sends future mail there (a filter), and so do archive and delete with `always`
   * (plan 217; the filter is made first). A failure after some slices carries `{ undoId }`
   * in its details, and `{ filterUndo }` once the filter was made. `filterUndo` lets
   * similar.undo take the filter back.
   */
  "similar.apply": m<{ affected: number; skipped: number; undoId: number | null; filter: { id: number; filterUndo: number | null } | null; filterFailed: boolean }>()(
    z.object({ threadIds: z.array(id).max(200), scope: similarScope, action: z.enum(SIMILAR_ACTIONS), jobId: jobId.optional(), filterName, always: z.boolean().optional() }),
    { timeoutMs: 300_000 },
  ),
  /** Takes back similar.apply: the filter first (no new mail caught meanwhile), then the threads. Retryable: a failure keeps it. */
  "similar.undo": m<{ restored: number }>()(z.object({ undoId: id.nullable(), filterUndo: id.nullable(), jobId: jobId.optional() }), { timeoutMs: 300_000 }),

  /** A new category keeps its mail out of the Inbox unless asked (like a folder: plan 83's switch turns it on). */
  "categories.create": m<Category>()(
    /** color: absent, the next one (plan 237) */
    z.object({ name: z.string().trim().min(1).max(60), color: categoryColorSchema.optional(), showInInbox: z.boolean().default(false) }),
  ),
  "categories.update": m<Category>()(
    z.object({
      id,
      name: z.string().trim().min(1).max(60).optional(),
      color: categoryColorSchema.optional(),
      position: z.number().int().min(0).optional(),
      autoApply: z.boolean().optional(),
      showInInbox: z.boolean().optional(),
      /** plan 319: what the AI is told belongs here; empty or null clears it */
      aiNote: z.string().trim().max(CATEGORY_AI_NOTE_MAX).nullable().transform((v) => v || null).optional(),
    }),
  ),
  /** The sidebar order: positions follow `ids` (one transaction); returns the new list. */
  "categories.reorder": m<Category[]>()(z.object({ ids: z.array(id).min(1).max(1000) })),
  "categories.delete": m<{ ok: true }>()(z.object({ id })),
  /** The one way the UI files threads (picker, drag and drop, snackbar, accepted suggestion): it trains the model and returns what changed for undo. */
  "categories.addThreads": m<AddThreadsResult>()(
    z.object({ categoryId: id, threadIds: ids, source: z.enum(CATEGORIZE_SOURCES).default("picker") }),
  ),
  /**
   * Drag and drop, "Mover a…": an exclusive move. Afterwards every thread is
   * in `to` and in no other category, in one transaction; `moved` are the
   * threads that left at least one. categorize.undo on the returned batch
   * restores every membership exactly.
   */
  "categories.moveThreads": m<AddThreadsResult & { batchId: number; moved: number[] }>()(
    z.object({ to: id, threadIds: ids, source: z.enum(CATEGORIZE_SOURCES).default("dnd") }),
    // 5,000 threads in 20 categories each, in slices a busy machine keeps small
    { timeoutMs: 300_000 },
  ),
  /** Files every thread of a scope ("select all N" → Categorías), sliced like the picker's large adds; undo with categorize.undo. */
  "categories.addScope": m<{ added: number; batchId: number | null }>()(
    z.object({ categoryId: id, scope: threadScope, jobId: jobId.optional() }).strict(),
    { timeoutMs: 300_000 },
  ),
  /** "user" removals teach the model (a strong negative); "undo" takes back the user's own add without learning anything. */
  "categories.removeThreads": m<{ removed: number }>()(
    z.object({ categoryId: id, threadIds: ids, reason: z.enum(["user", "undo"]).default("user") }),
  ),

  /**
   * Plan 77: "Everything from X → Out of C". Every thread from the sender in
   * the category leaves it (as a user removal: the model learns it), as a
   * journaled move; categorize.undo on the batch puts back every row,
   * example and decision. A failure partway carries `{ batchId }` in its
   * details, so what was done can still be undone.
   */
  "categories.removeSender": m<{ batchId: number | null; removed: number[] }>()(
    z.object({ categoryId: id, email: z.string().trim().email().max(320) }),
    { timeoutMs: 300_000 },
  ),

  /** What the snackbar offers after filing: same sender / domain / list, distinguishing words, a filter draft. */
  "categorize.quickActions": m<QuickActions>()(z.object({ categoryId: id, threadIds: z.array(id).min(1).max(200) })),
  "categorize.count": m<{ count: number; capped: boolean }>()(z.object({ categoryId: id, scope: categorizeScope })),
  "categorize.preview": m<{ count: number; capped: boolean; sample: ThreadSummary[] }>()(
    z.object({ categoryId: id, scope: categorizeScope, limit: z.number().int().min(0).max(50).default(20) }),
  ),
  /**
   * Files every thread in the scope (resolved once, then added in slices); undo with categorize.undo. A failure
   * partway carries `{ batchId }` in its details. Plan 80: `always` (sender, subject; plan 81: domain, list) also ensures the
   * filter that files future mail there; `filterUndo` lets similar.undo take it back.
   */
  "categorize.apply": m<{ batchId: number | null; added: number; filter: { id: number; filterUndo: number | null; retargeted: { from: number } | null } | null; filterFailed: boolean }>()(
    // a filter says who sent it (and the subject), the domain or the list (plan 81), or words (plan 89); a search can't be filed always
    // plan 91: `move` files the set exclusively (a drag's semantics: other categories left, journaled; categorize.undo restores)
    z.object({ categoryId: id, scope: categorizeScope, always: z.boolean().optional(), filterName, move: z.boolean().optional() }).refine((p) => !p.always || p.scope.kind !== "query"),
    { timeoutMs: 120_000 },
  ),
  /** Plan 80: "Always file here" for one thread: same subject from its sender, then all from them, with how many each files now. */
  "categorize.alwaysOffers": m<{ senderName: string | null; offers: { scope: AlwaysScope; count: number; capped: boolean }[] }>()(z.object({ categoryId: id, threadId: id })),
  /** Takes back one batch; for a move, atomically restores the source too (`restored`). Idempotent. */
  "categorize.undo": m<{ removed: number; restored?: number }>()(z.object({ batchId: id }), { timeoutMs: 300_000 }),
  "categorize.predict": m<Prediction[]>()(z.object({ threadId: id })),
  "categorize.suggestions": m<{ items: (ThreadSummary & { prediction: Prediction })[] }>()(
    z.object({ categoryId: id.optional(), limit: z.number().int().min(1).max(200).default(100), accounts: spaceAccounts.optional() }),
  ),
  /** Answer to a suggestion: accept files it (as a suggestion), reject is a negative example. */
  "categorize.feedback": m<{ ok: true }>()(z.object({ threadId: id, categoryId: id, verdict: z.enum(["accept", "reject"]) })),
  /** plan 323: "not this category" for each thread a folded To sort row stands for (one page of suggestions at most) */
  "categorize.reject": m<{ ok: true }>()(z.object({ categoryId: id, threadIds: z.array(id).min(1).max(200) })),
  "categorize.stats": m<CategoryModelStats[]>()(empty),

  /** plan 326: `accounts`, a space's counts (What matters' number included); the Dock's stay whole */
  "counts.get": m<Counts>()(z.object({ accounts: spaceAccounts.optional() }).default({})),
  /** plan 419: the phone's pills' unread counts for one account, a space or all accounts, with the lists' own predicates */
  "counts.inboxParts": m<InboxPartsResult>()(z.object({ accountId: id.optional(), accounts: spaceAccounts.optional() }).default({})),

  "filters.list": m<Filter[]>()(empty),
  /** plan 321 §3–§4: the synced filters that aren't active on this Mac, and why (an i18n key) */
  "filters.inactive": m<{ filters: { syncId: string; name: string; reason: import("@terno/i18n").TextKey }[] }>()(empty),
  "filters.save": m<Filter>()(
    z.object({
      id: id.optional(),
      name: z.string().trim().min(1).max(120),
      enabled: z.boolean(),
      source: z.enum(["manual", "ai", "learned"]),
      rule: filterRuleSchema,
      /** plan 90: the builder sends false when the user changed an automatic filter (it becomes theirs); absent keeps it */
      auto: z.boolean().optional(),
    }),
  ),
  "filters.delete": m<{ ok: true }>()(z.object({ id })),
  /** Plan 90: filters on or off at once, each only if unchanged since read; `filterUndo` (similar.undo) takes it back. */
  "filters.setEnabled": m<{ changed: number; filterUndo: number | null }>()(z.object({ ids: z.array(id).min(1).max(500), enabled: z.boolean() })),
  /** Plan 90: Terno's enabled filters that file these threads (their root inbound mail) into the category. */
  "filters.autoFor": m<{ filters: { id: number; name: string }[] }>()(z.object({ categoryId: id, threadIds: z.array(id).min(1).max(200) })),
  "filters.preview": m<{ count: number; sample: ThreadSummary[] }>()(
    z.object({ rule: filterRuleSchema, limit: z.number().int().min(0).max(100).default(20) }),
  ),
  /** Plan 89: a background job (progress on `jobId`); one at a time per filter (BAD_REQUEST); a failure partway carries the counts so far. */
  "filters.apply": m<{ matchedMessages: number; affectedThreads: number }>()(
    z.object({ id, jobId: z.string().max(100).optional() }),
    { timeoutMs: 30 * 60_000 },
  ),
  "filters.generate": m<{ name: string; rule: FilterRule; explanation: string }>()(
    z.object({ prompt: z.string().trim().min(3).max(2000) }),
    { timeoutMs: 120_000 },
  ),

  "learning.proposals": m<LearnedProposal[]>()(empty),
  // name: the filter's name in the user's language (the backend has none; without it, English)
  "learning.accept": m<Filter>()(z.object({ key: z.string().max(400), name: z.string().trim().min(1).max(120).optional() })),
  "learning.dismiss": m<{ ok: true }>()(z.object({ key: z.string().max(400) })),

  /** `messageId`: the sent copy shown in the thread until the server's replaces it */
  "compose.send": m<{ opId: string; threadId: number; messageId: number }>()(composeSend),
  /** plan 94: the same send, prepared now, sent at `sendAt` (its draft stays until then; past: at once); plan 435: `unlessReply` */
  "compose.schedule": m<{ ok: true }>()(withRecipient(composeSendFields.extend({ draftId: id, draftGeneration: z.string().min(1).max(64), draftRevision: z.number().int().positive(), sendAt: z.number().int().nonnegative(), /** plan 435: only if nobody replies first (a reply only) */ unlessReply: z.boolean().optional() }))),
  /** plan 158: Send's Undo window: a schedule of the user's undoSendSeconds (plan 188), on the backend's clock, that isn't listed as one (`scheduled.cancel` takes it back). With no room to hold it, it's queued as a plain send */
  "compose.hold": m<{ held: true } | { held: false; threadId: number; messageId: number }>()(withRecipient(composeSendFields.extend({ draftId: id, draftGeneration: z.string().min(1).max(64), draftRevision: z.number().int().positive(), holdSeconds: undoSendSeconds.optional() }))),
  /** plan 116: what is waiting to be forwarded, held, going, and what settled lately; the questions past the cap */
  "forwards.list": m<import("../forwarding").ForwardSnapshot>()(empty),
  /** the user's Cancel (those still waiting or held) */
  "forwards.cancel": m<{ cancelled: number }>()(z.object({ ids: z.array(id).min(1).max(1000) }).strict()),
  /** the notice's Cancel: every forward still waiting that was made by then (id ≤ upTo) */
  "forwards.cancelWaiting": m<{ cancelled: number }>()(z.object({ upTo: id }).strict()),
  /** a failed forward (nothing went) waits again */
  "forwards.retry": m<{ ok: true }>()(z.object({ id }).strict()),
  /** past the cap: Keep forwarding (true) or Stop (false) */
  "forwards.answer": m<{ ok: true }>()(z.object({ rule: z.object({ kind: z.enum(["category", "filter"]), id }).strict(), keep: z.boolean() }).strict()),
  /** plan 321 §5: forwarding where categories and filters sync: each account's home, what waits for this Mac's approval */
  "forwards.syncState": m<import("../forwarding").ForwardSyncState>()(empty),
  /** plan 321 §5: "Turn it on here": this Mac, holding the accounts, approves the rule's forward as it is now */
  "forwards.approve": m<{ ok: boolean }>()(z.object({ rule: z.object({ kind: z.enum(["category", "filter"]), id }).strict() }).strict()),
  /** plan 321 §5: "Send them from this Mac": take over the account's forwards from a device that's away (false: it isn't now) */
  "forwards.takeOver": m<{ ok: boolean }>()(z.object({ accountId: id }).strict()),
  /** plan 321 §5: what a take-over couldn't be sure went out: Forward them (true) or Leave them; how many were planned */
  "forwards.answerTakeOver": m<{ planned: number }>()(z.object({ accountId: id, forward: z.boolean() }).strict()),
  /** plan 321 §5 (review A1): "Forward from this Mac too": forwards sync managed for the account go from this Mac too while it doesn't sync */
  "forwards.forwardHere": m<{ ok: boolean }>()(z.object({ accountId: id }).strict()),
  /** plan 321 §5: on the home, its forwards are sent from another of the account's devices from now on (its queue finishes first) */
  "forwards.moveHome": m<{ ok: boolean; unfinished?: true }>()(z.object({ accountId: id, to: z.string().min(1).max(128) }).strict()),
  /** a category's trigger: where its new mail is forwarded (null: nowhere) */
  "categories.setForward": m<Category>()(z.object({ categoryId: id, forward: z.object({ addresses: z.array(address).min(1), enabled: z.boolean() }).strict().nullable() }).strict()),
  "scheduled.list": m<ScheduledSnapshot>()(empty),
  "scheduled.reschedule": m<{ ok: true }>()(z.object({ draftId: id, sendAt: z.number().int().nonnegative(), now: z.literal(true).optional(), expectedSendAt: z.number().int().nonnegative().optional() }).strict()),
  /** plan 435 (the owner's pick B1): a scheduled reply's condition turned on or off in place, its time unchanged (renderer only) */
  "scheduled.unlessReply": m<{ ok: true }>()(z.object({ draftId: id, on: z.boolean() }).strict()),
  /** the draft is an ordinary draft again */
  "scheduled.cancel": m<{ ok: true; pending?: true }>()(z.object({ draftId: id }).strict()),
  /** plan 371: another device's send cancelled from here (false: it had gone already, or was being sent) */
  "scheduled.cancelElsewhere": m<{ ok: boolean }>()(z.object({ sendId: z.string().regex(/^[A-Za-z0-9_-]{22}$/) }).strict()),
  /** failures the user has seen */
  "scheduled.ackFailed": m<{ ok: true }>()(z.object({ ids: z.array(z.string().max(64)).max(100) }).strict()),
  /** null: the draft is gone (sent or discarded elsewhere). A stale baseRevision never overwrites: it saves a new draft. */
  "captureRepairs.list": m<import("../capture-repair").CaptureRepairPage>()(z.object({ accountId: id, after: z.string().max(1048576).optional() }).strict()),
  "captureRepairs.retry": m<{ repair: import("../capture-repair").CaptureRepair | null }>()(z.object({ accountId: id, key: z.string().max(1048576), revision: z.number().int().nonnegative() }).strict(), { timeoutMs: 120_000 }),
  "attachments.retry": m<{ ok: true }>()(z.object({ accountId: id, messageId: id }).strict(), { timeoutMs: 120_000 }),
  "attachments.create": m<AttachmentRef>()(z.object({ accountId: id, filename: z.string().max(1000), mime: z.string().max(120), size: z.number().int().min(0).max(18 * 1024 * 1024), contentId: z.string().max(300).nullable().optional() }).strict()),
  "attachments.append": m<{ ok: true }>()(assetRequest.extend({ index: z.number().int().min(0).max(384), dataBase64: z.string().max(65536) }).strict()),
  "attachments.seal": m<{ ok: true }>()(assetRequest),
  "attachments.info": m<AttachmentRef>()(assetRequest),
  "attachments.read": m<{ dataBase64: string | null }>()(assetRequest.extend({ index: z.number().int().min(0).max(384) }).strict()),
  /** plan 185, agents only: which kept file that is, its place checked */
  "attachments.agentLocate": m<AgentAttachment>()(agentAttachmentRequest),
  /** plan 185, agents only: the same, plus a copy for the agent to read with its own tools */
  "attachments.agentFile": m<AgentAttachment & { path: string }>()(agentAttachmentRequest, { timeoutMs: 120_000 }),
  "attachments.discard": m<{ ok: true }>()(assetRequest),
  /** plan 434, renderer-only (what the user sent whom is mail content): the files sent the person `replyTo` is from */
  "attachments.sentFiles": m<{ sent: import("../file-ask").SentFiles[] }>()(z.object({ accountId: id, replyTo: id, threadId: id, only: id.optional(), limit: z.number().int().min(1).max(50) }).strict()),

  "drafts.save": m<Draft | null>()(
    z.object({
      id: id.optional(),
      generation: z.string().max(64).optional(),
      baseRevision: z.number().int().min(0).optional(),
      accountId: id,
      threadId: id.nullable().optional(),
      mode: z.enum(DRAFT_MODES).optional(),
      to: z.array(draftAddress).max(MAX_RECIPIENTS).default([]),
      cc: z.array(draftAddress).max(MAX_RECIPIENTS).default([]),
      bcc: z.array(draftAddress).max(MAX_RECIPIENTS).default([]),
      subject: z.string().max(998).default(""),
      subjectEdited: z.boolean().optional(),
      bodyText: z.string().max(5_000_000).default(""),
      // plan 16: omitted = a plain draft (every save rewrites the body); only the renderer's is kept
      bodyHtml: z.string().max(20_000_000).default(""),
      attachments: attachmentRefs.optional(),
      quotedText: z.string().max(5_000_000).optional(),
      includeQuote: z.boolean().optional(),
      replyContext: z.object({ subject: z.string().max(998), sourceId: id, sourceAccountId: id, rfcMessageId: z.string().max(1000).nullable().optional(), contextId: z.string().min(1).max(64).optional() }).nullable().optional(),
      inReplyToMessageId: id.nullable().optional(),
      forwardOfMessageId: id.nullable().optional(),
      showSourceContext: z.boolean().optional(),
      uiState: z.enum(["open", "collapsed"]).optional(),
      // plan 210 (iteration 4): kept only on a forward; absent keeps what's stored, null clears it
      handoff: handoff.nullable().optional(),
      // plan 351: absent keeps what's stored, null clears it (the account's default again)
      signature: draftSignatureSchema.nullable().optional(),
      sendAs: senderRef.nullable().optional(),
      // plan 433: likewise (the app's composer only)
      checks: draftChecksSchema.nullable().optional(),
      // plan 545: original forward parts removed by the user (omitted preserves stored state; null marks legacy/unknown)
      forwardExcluded: forwardExcludedSchema.nullable().optional(),
    }),
  ),
  /** plan 18: a draft or a recipient field opened: the autocomplete models restore or build (once) */
  "compose.warm": m<{ ok: true }>()(empty),
  /** recipients for what is typed in To/Cc/Bcc (in-memory; ready: false while the index is first built) */
  "compose.suggestRecipients": m<{ items: { name: string; email: string }[]; ready: boolean }>()(
    z.object({
      query: z.string().max(320),
      exclude: z.array(z.string().max(320)).max(600).default([]),
      accountId: id.optional(),
      limit: z.number().int().min(1).max(10).default(6),
    }),
    // a suggestion that comes late is no suggestion
    { timeoutMs: 3000 },
  ),
  /** the best few people per first letter and digit, so a first keystroke shows suggestions at once (a recipient field focused) */
  "compose.recipientInitials": m<Record<string, { name: string; email: string }[]>>()(z.object({ accountId: id.optional() }), { timeoutMs: 5000 }),
  "drafts.list": m<Draft[]>()(z.object({ threadId: id.optional() }).strict()),
  "drafts.sourceContext": m<{ threadId: number; accountId: number } | null>()(z.object({ messageId: id }).strict()),
  /** plan 299: `revision`, only while the draft is at it (an agent's delete) */
  "drafts.delete": m<{ ok: true }>()(z.object({ id, generation: z.string().max(64).optional(), revision: z.number().int().positive().optional() })),

  "accounts.addImap": m<ConnectedAccount>()(
    z.object({
      email: z.string().email(),
      displayName: z.string().trim().max(200),
      imap: imapServer,
      smtp: imapServer,
      password: z.string().min(1).max(1000),
      verify: z.boolean().default(true),
      /** plan 79: the days of mail asked for when connecting; absent: the General setting */
      syncWindowDays: syncWindow.optional(),
      /** plan 533: with its calendar (Terno's own): Calendar goes on here */
      calendar: z.boolean().optional(),
    }),
    { timeoutMs: 60_000 },
  ),
  /** plan 533: `calendar` asks for the account's calendar in the same sign-in, and turns Calendar on here */
  "accounts.connectGmail": m<ConnectedAccount>()(z.object({ syncWindowDays: syncWindow.optional(), calendar: z.boolean().optional() }).strict(), { timeoutMs: 300_000 }),
  /** plan 259: an Outlook mailbox through Microsoft's sign-in in the browser (desktop: the loopback) */
  "accounts.connectMicrosoft": m<ConnectedAccount>()(z.object({ syncWindowDays: syncWindow.optional(), calendar: z.boolean().optional() }).strict(), { timeoutMs: 300_000 }),
  /**
   * web: an access token from Google's token model (the page signs in); connects the mailbox or renews its token.
   * With `accountId` (plan 25: signing that account in again) the token must be that account's, else nothing changes.
   */
  "accounts.connectGmailToken": m<Account>()(z.object({ accessToken: z.string().min(1).max(4096), expiresIn: z.number().int().min(60).max(86_400), accountId: id.optional(), syncWindowDays: syncWindow.optional() }), { timeoutMs: 60_000 }),
  "accounts.testSender": m<{ challenge: string }>()(z.union([
    senderTest.extend(smtpLogin.shape).strict(),
    senderTest.extend({ preset: z.literal("smtp2go"), user: smtpLogin.shape.user, password: smtpLogin.shape.password }).strict(),
    senderTest.extend({ preset: z.literal("cloudflare"), password: smtpLogin.shape.password }).strict(),
    senderTest.extend({ connectionId: z.string().uuid() }).strict(),
  ]), { timeoutMs: 120_000 }),
  "accounts.confirmSender": m<{ ok: true }>()(z.object({ id, challenge: z.string().uuid(), code: z.string().trim().min(1).max(16) }).strict()),
  "accounts.cancelSender": m<{ ok: true }>()(z.object({ id, challenge: z.string().uuid() }).strict()),
  "accounts.removeSender": m<{ ok: true }>()(z.object({ id, senderId: z.string().uuid() }).strict()),
  "accounts.refreshSendAs": m<{ ok: true }>()(z.object({ id }).strict(), { timeoutMs: 120_000 }),
  "accounts.update": m<Account>()(
    z.object({
      id,
      displayName: z.string().trim().min(1).max(200).optional(),
      color: categoryColorSchema.optional(),
      senderName: z.string().trim().max(200).optional(),
      /** plan 351: the signature its new messages get, and its replies and forwards (null: none) */
      signatureNew: signatureIdSchema.nullable().optional(),
      signatureReply: signatureIdSchema.nullable().optional(),
      defaultSender: senderRef.nullable().optional(),
      aliasSignature: aliasSignatureSchema.optional(),
      /** null: the general setting */
      syncWindowDays: syncWindow.nullable().optional(),
      /** plan 86 (Gmail): Promotions and Social apart from the Inbox */
      separateTabs: z.boolean().optional(),
      followups: z.boolean().optional(),
      /** plan 211: "Use AI with this account" */
      ai: z.boolean().optional(),
      /** plan 211: "Show in What matters" */
      feed: z.boolean().optional(),
      /** plan 238: in the all-accounts Inbox and its unread count */
      unified: z.boolean().optional(),
    }),
  ),
  /** plan 484: the addresses learned to reach this account (a forward, an alias), newest first; removed ones aren't listed */
  "accounts.routes": m<string[]>()(z.object({ id }).strict()),
  /** plan 484: one of them stops counting, and is never learned again */
  "accounts.removeRoute": m<{ ok: true }>()(z.object({ id, address: z.string().trim().min(3).max(320) }).strict()),
  /** the remove's Undo */
  "accounts.restoreRoute": m<{ ok: true }>()(z.object({ id, address: z.string().trim().min(3).max(320) }).strict()),
  /** plan 169: the sidebar's order (dragged); accounts left out keep theirs after the given ones */
  "accounts.reorder": m<Account[]>()(z.object({ ids: z.array(id).min(1).max(1000) })),
  /**
   * Signs a connected mailbox in again (a revoked Gmail grant, a changed IMAP
   * password): Google for the same address, or the password verified with a
   * live login. Its waiting actions resume and it syncs.
   */
  "accounts.reconnect": m<Account>()(z.object({ id, password: z.string().min(1).max(1000).optional() }), { timeoutMs: 300_000 }),
  /** plan 125: a Gmail account's grant is withdrawn at Google after the local removal; `google` says how that went */
  "accounts.remove": m<{ ok: true; google?: "revoked" | "failed" }>()(z.object({ id })),

  /**
   * Plan 107: an account's own folders, changed on its server (IMAP mailboxes, Gmail labels), one change at a time
   * per account. `parent`: the folder it goes in (null: the top). Names are checked against the server's catalog.
   */
  "folders.create": m<Folder>()(z.object({ accountId: id, parent: folderKey.nullable(), name: folderName }), { timeoutMs: 120_000 }),
  /** Plan 107: a new name for a folder (its subfolders follow). `renamed`: where each one went. */
  "folders.rename": m<{ renamed: FolderRename[] }>()(z.object({ accountId: id, key: folderKey, name: folderName }), { timeoutMs: 120_000 }),
  /** Plan 107: deletes a folder and its subfolders on the server (IMAP: with their mail). `deleted`: their keys. */
  "folders.delete": m<{ deleted: string[] }>()(z.object({ accountId: id, key: folderKey }), { timeoutMs: 300_000 }),
  /**
   * Plan 127: threads into a folder of their account, out of `from` (the folder they're dragged from) and out of the
   * Inbox, unless they're in a category shown there and none hidden (`kept` of them stay). `threads.undo` takes it back.
   */
  "folders.moveThreads": m<{ affected: number; kept: number; undoId: number | null }>()(
    z.object({ accountId: id, folder: folderKey, from: folderKey.nullable(), threadIds: z.array(id).min(1).max(5000), jobId: jobId.optional() }),
    { timeoutMs: 300_000 },
  ),
  /**
   * Plan 127: the same for a scope, resolved once and sliced with progress. Plan 128: and a filter for its new mail,
   * saved first (`filterFailed`: only what's there moved). `similar.undo` takes back both; a failure partway carries
   * `{ undoId, filterUndo }` in its details.
   */
  "folders.moveScope": m<{ affected: number; kept: number; undoId: number | null; filter: { id: number; filterUndo: number | null; retargeted: { from: string } | null } | null; filterFailed: boolean }>()(
    z.object({ accountId: id, folder: folderKey, from: folderKey.nullable(), scope: similarScope, filterName: filterName.unwrap(), jobId: jobId.optional() }),
    { timeoutMs: 300_000 },
  ),
  /** Plan 107: what a delete takes with it, for its confirmation (messages in the folder and its subfolders, here) */
  "folders.count": m<{ messages: number; folders: number }>()(z.object({ accountId: id, key: folderKey })),
  /** Plan 107: a folder (or a standard row) below Starred, or not: the list kept, with its revision (as `favoriteFolders`) */
  /**
   * Plan 326: one change to the spaces, by id, applied alone on the backend and announced (`spaces`); `space` is the one it
   * touched (a delete's, with its `index`, is what its Undo restores).
   */
  /** plan 326: the spaces as they are, with the revision the last change was announced at (a window back from a reconnect) */
  "spaces.list": m<SpacesSnapshot>()(empty),
  "spaces.edit": m<{ snapshot: SpacesSnapshot; space: Space | null; index: number; moved?: SpaceMoved }>()(
    z.object({
      edit: z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("create"), name: z.string().max(SPACE_NAME_MAX * 4), accounts: spaceAccounts }),
        z.object({ kind: z.literal("rename"), id: spaceId, name: z.string().max(SPACE_NAME_MAX * 4) }),
        z.object({ kind: z.literal("mark"), id: spaceId, mark: z.string().max(64) }),
        z.object({ kind: z.literal("accounts"), id: spaceId, accounts: spaceAccounts }),
        z.object({ kind: z.literal("account"), id: spaceId, accountId: id, on: z.boolean() }),
        z.object({ kind: z.literal("moveAccount"), accountId: id, from: spaceId.nullable(), to: spaceId }),
        z.object({ kind: z.literal("move"), id: spaceId, to: z.number().int().min(0).max(SPACES_MAX) }),
        z.object({ kind: z.literal("delete"), id: spaceId }),
        z.object({ kind: z.literal("restore"), space: z.object({ id: spaceId, name: z.string().min(1).max(SPACE_NAME_MAX), accounts: spaceAccounts, mark: z.string().max(64).optional() }), index: z.number().int().min(0).max(SPACES_MAX) }),
      ]),
    }),
  ),
  "folders.favorite": m<FavoriteFoldersSnapshot>()(folderTarget.extend({ on: z.boolean() }).superRefine(oneTarget)),
  /**
   * Plan 107: an .mbox of a folder's messages from this computer's copy, as a session: `start` fixes the messages
   * (by date, then id) and says how many; each `next` gives the following text (bounded by size and time), until
   * `done`; `cancel` ends it early. A session idle for a minute ends by itself.
   */
  // `requestId`: the renderer's own, so a cancel while it starts (no exportId yet) stops it (Codex code review round 14 #3)
  "folders.exportStart": m<{ exportId: string; total: number; name: string }>()(folderTarget.extend({ requestId: z.string().min(1).max(100).optional() }).superRefine(oneTarget)),
  "folders.exportNext": m<{ text: string; done: number; total: number; finished: boolean; missingAttachments: number; partialBodies: number }>()(z.object({ exportId: z.string().min(1).max(100) }), { timeoutMs: 60_000 }),
  // a session's exportId, or a start's requestId while it starts
  "folders.exportCancel": m<{ ok: true }>()(z.object({ exportId: z.string().min(1).max(100) })),

  /** Plan 69: what the mailbox takes on this device, by view, and what each age would remove (read in slices; nothing kept). */
  "storage.report": m<StorageReport>()(empty, { timeoutMs: 120_000 }),
  /**
   * Plan 69: removes this device's copy of old conversations (the mail server keeps its own): those of `buckets`
   * whose newest message is older than `olderThanDays`, never starred, replied, drafted or unsettled ones. Sliced,
   * with `bulkProgress` for `jobId` (in messages); one at a time. Not undoable.
   */
  "storage.remove": m<{ threads: number; messages: number; compact: "done" | "onRestart" | "none" }>()(
    z.object({
      buckets: z.array(z.enum(REMOVABLE_BUCKETS)).min(1).max(REMOVABLE_BUCKETS.length),
      olderThanDays: z.number().int().refine((d) => (STORAGE_AGES as readonly number[]).includes(d)),
      jobId: jobId.optional(),
    }).strict(),
    { timeoutMs: 600_000 },
  ),

  "settings.update": m<AppSettings>()(settingsPatch),

  "ai.providers": m<{ providers: ProviderDescriptor[]; presets: PresetDescriptor[] }>()(empty),
  "ai.listModels": m<{ models: ModelInfo[]; tookMs: number }>()(aiTarget, { timeoutMs: 15_000 }),
  "ai.test": m<AiTestResult>()(aiTarget.extend({ model: z.string().trim().min(1).max(200) }), { timeoutMs: 120_000 }),
  /** Plan 298 (revision 7): after Pro, the user's own provider may have their mail again. */
  "ai.confirmOwn": m<AppSettings>()(empty),
  /** Lets the saved key be sent to the provider's current endpoint (after the endpoint changed). */
  "ai.confirmKey": m<AppSettings>()(z.object({ provider: z.enum(AI_PROVIDER_IDS), preset: z.enum(COMPATIBLE_PRESETS).optional() })),
  "ai.setKey": m<AppSettings>()(
    z.object({ provider: z.enum(AI_PROVIDER_IDS), preset: z.enum(COMPATIBLE_PRESETS).optional(), value: z.string().trim().max(1000) }),
  ),

  /** Stops one of this connection's requests. */
  "ai.cancel": m<{ ok: true }>()(z.object({ requestId: z.string().min(1).max(64) })),
  "ai.usage": m<AiUsageReport>()(empty),
  /**
   * Plan 132 §7: a conversation's summary, by hand: any thread that isn't in spam or trash, however old. Cancellable
   * with `ai.cancel`. It runs at once: where AI sends mail is said where the provider is chosen (plan 131, no per-use consent).
   */
  // plan 242: `again`, Dev mode's only (a local build): what's stored isn't handed back, the model is asked
  // plan 279: `since`, the earliest message the reader saw unread in this showing (the dwell reads it before anyone asks)
  "ai.summarize": m<AiSummarizeResult>()(z.object({ threadId: id, requestId: z.string().min(1).max(64), again: z.literal(true).optional(), since: id.optional() }), { timeoutMs: 120_000 }),
  /** Plan 132 §6: the summary an open reader shows. Mail content: renderer only, never for MCP. */
  "ai.summaries.get": m<AiSummaryRead>()(z.object({ threadId: id })),
  /** What the automatic summaries are doing, for Settings → AI. */
  "ai.summaries.status": m<AiSummariesStatus>()(empty),
  /** Settings → Storage → Clear AI data. */
  /** plan 320 §3.5 (A8): `shared`, the answers shared between this Terno account's devices: cleared, or pending until this Mac reaches them */
  "ai.summaries.clear": m<{ ok: true; shared?: "cleared" | "pending" }>()(empty),

  // plan 282: Put away. All renderer-only: none of these is in MCP_ALLOWED.
  /** what Terno and the user's rules took out of the Inbox in the last 7 days, Needs a look first, then newest */
  "putAway.page": m<{ items: ThreadSummary[]; placements: Placement[]; next: { needsLook: boolean; at: number; threadId: number } | null }>()(
    z.object({ after: z.object({ needsLook: z.boolean(), at: z.number().int(), threadId: id }).optional(), limit: z.number().int().min(1).max(200).default(100), accounts: spaceAccounts.optional() }),
  ),
  /** the Inbox's line: conversations that need a look, put away since the user last saw them; `through`, what `seen` takes */
  "putAway.needsLook": m<{ count: number; first: { threadId: number; name: string } | null; through: number }>()(z.object({ accounts: spaceAccounts.optional() }).default({})),
  /** the line was dismissed or Put away opened: what was counted up to `through` is seen */
  "putAway.seen": m<{ ok: true }>()(z.object({ through: z.number().int().min(0) })),
  /** Back to Inbox: whatever keeps each conversation out (archived, deleted, moved, a rule's hidden filing); one exact Undo (threads.undo) */
  "putAway.back": m<{ undoId: number | null; affected: number; /** the conversations it brought back */ threadIds: number[] }>()(z.object({ items: z.array(z.object({ threadId: id, at: z.number().int() })).min(1).max(500) })),
  /** "Don't file {sender} automatically", from Terno's filing of this conversation as the window showed it (`at`); Undo: putAway.keepUndo */
  "putAway.keep": m<{ undoId: string; inInbox: boolean }>()(z.object({ threadId: id, at: z.number().int() })),
  /** "Not {category}" on Terno's filing, as the window showed it: a correction, journaled whole; Undo: categorize.undo */
  "putAway.not": m<{ batchId: number | null; inInbox: boolean }>()(z.object({ threadId: id, at: z.number().int() })),
  "putAway.keepUndo": m<{ ok: true }>()(z.object({ undoId: z.string().min(1).max(64) })),
  /** Stop the rule that put this conversation away (only while it's unchanged): filters.setEnabled's answer, its Undo there */
  "putAway.stopRule": m<{ filterUndo: number | null }>()(z.object({ threadId: id, at: z.number().int() })),
  /** Stop's second step, from this conversation's placement: what its rule (off now, unchanged) still keeps put away, as putAway.back takes it */
  "putAway.byRule": m<{ items: { threadId: number; at: number }[] }>()(z.object({ threadId: id, at: z.number().int(), accounts: spaceAccounts.optional() })),
  /** Settings → Categories: the senders kept out of a category's automatic filing, and taking one back */
  "putAway.kept": m<{ senders: { categoryId: number; sender: string; at: number }[] }>()(empty),
  "putAway.removeKept": m<{ removed: boolean }>()(z.object({ categoryId: id, sender: z.string().min(1).max(400) })),

  // plan 281: People. Renderer-only (not in MCP_ALLOWED): what's open between you and each person is mail content.
  // plan 287: each read takes People's filter (the page and the last emails its accounts only)
  /** `known`: the Everyone the renderer holds (`everyoneVersion`): it isn't sent again unless it changed */
  "people.list": m<PeopleList>()(z.object({ known: z.number().int().optional(), filter: peopleFilter.optional() })),
  /** resolves once the recipient index answers (or won't this session): the list reads again then, nothing polled */
  "people.ready": m<{ index: PeopleIndexState }>()(empty, { timeoutMs: 300_000 }),
  /** names and addresses only, never content; latest wins per client */
  "people.search": m<PeopleSearch>()(z.object({ query: z.string().max(320), filter: peopleFilter.optional() })),
  /** `except`: the card's, the conversation open beside it ("Last time" is another's) */
  /** each address's last conversation (its date, 0 for none), as a person's page heads with it: the rows drawn in Everyone and a search */
  "people.lastEmails": m<{ last: Record<string, number> }>()(z.object({ emails: z.array(z.string().min(3).max(320)).max(PEOPLE_LAST_MAX), filter: peopleFilter.optional() })),
  /**
   * plan 456: one person pinned to People's top (first, or at `at`: Undo of an unpin) or not, in one turn of the stored
   * settings (`PeoplePinEdit`: what it did, for an exact Undo). Past the cap, refused.
   */
  "people.pin": m<PeoplePinEdit>()(z.object({ email: z.string().trim().max(320).refine(isValidEmail, "Invalid email address"), name: z.string().max(400), on: z.boolean(), at: z.number().int().min(0).max(PEOPLE_PINNED_MAX).optional() })),
  "people.person": m<PersonPage | null>()(z.object({ email: z.string().min(3).max(320), conversations: z.number().int().min(0).max(PERSON_CONVERSATIONS_MAX).optional(), except: z.number().int().positive().optional(), filter: peopleFilter.optional() })),

  // plan 142. All renderer-only: none of these is in MCP_ALLOWED.
  "followups.list": m<FollowupsSnapshot>()(empty),
  /** the threads of these rows, for the list and the Inbox's top: one a thread (revision 10) */
  "followups.threads": m<{ items: ThreadSummary[] }>()(z.object({ onTop: z.boolean(), accountId: id.optional(), accounts: spaceAccounts.optional() })),
  /**
   * plan 210 (iteration 4): `with`, the other promises a reply's row shows (`TodayWhy.with`), acted on with it, all or none;
   * a promise acted on alone (the reader's line) names none
   */
  "followups.act": m<{ undoId: string | null; row: FollowupRow | null }>()(
    z.object({ id, revision: z.number().int().min(0), action: z.enum(["done", "dismiss", "later"]), dueAt: z.number().int().optional(), with: z.array(z.object({ source: z.enum(["dated", "promise"]), id, revision: z.number().int().min(0) })).max(FOLLOWUP_REPLY_MAX).optional() }),
  ),
  "followups.undo": m<{ ok: true }>()(z.object({ undoId: z.string().min(1).max(64) })),
  /** the Inbox's top ends for this thread: it was opened and stayed on screen */
  "followups.seen": m<{ ok: true }>()(z.object({ threadId: id })),
  /** the one-time check: how much, and what it would cost when the price is known */
  /** why it has stopped reading, for Settings */
  "followups.status": m<{ blockedBy: { kind: AiErrorKind; message: string } | null }>()(empty),
  /** plan 210 (iteration 2): one promise of yours whatever its state (a history line opened: its closed promise) */
  "followups.get": m<{ row: FollowupRow | null }>()(z.object({ id })),
  /** plan 204: Done, Dismiss and Later on a dated item, each with an exact Undo; never MCP */
  /** plan 537: `with`, its mail's other questions its row shows (`TodayWhy.with`), acted on with it, all or none */
  "dated.act": m<{ undoId: string | null; row: DatedRow | null }>()(
    z.object({ id: datedId, revision: z.number().int().min(0), action: z.enum(["done", "dismiss", "later"]), until: z.number().int().optional(), with: z.array(z.object({ source: z.literal("dated"), id, revision: z.number().int().min(0) })).max(DATED_ITEMS_MAX).optional() }),
  ),
  "dated.undo": m<{ ok: true }>()(z.object({ undoId: z.string().min(1).max(64) })),
  /**
   * Plan 210 (iteration 4, Change…): a dated item's or a promise's new day (`day`, local) and, when `time` ("HH:MM"), its
   * time; or, with `accept`, the move a later mail proposed for it. On every item it's the same thing as, at the revision
   * seen, all or none, with an exact Undo (`today.scheduleUndo`); never MCP
   */
  "today.schedule": m<{ undoId: string }>()(
    z.object({
      item: z.object({ source: z.enum(["dated", "promise"]), id, revision: z.number().int().min(0) }),
      to: z.union([z.object({ day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), time: z.string().regex(/^\d{2}:\d{2}$/).nullable() }), z.object({ accept: z.literal(true) })]),
    }),
  ),
  "today.scheduleUndo": m<{ ok: true }>()(z.object({ undoId: z.string().min(1).max(64) })),
  /**
   * Plan 215: Done ("no reply needed") and Later on a "Waiting on you" row, at the conversation's waiting date, its waiting
   * message and that message's record's revision as drawn (`TodayWhy.reply`), with an exact Undo (`today.waitingUndo`, STALE when it changed since); never MCP.
   * Plan 216: and Remove, off What matters only
   */
  "today.waitingAct": m<{ undoId: string }>()(z.object({ threadId: id, since: z.number().int(), message: id, rev: z.number().int().min(0), action: z.enum(["done", "later", "remove"]), until: z.number().int().optional() }).strict()),
  "today.waitingUndo": m<{ ok: true }>()(z.object({ undoId: z.string().min(1).max(64) })),
  /** a thread's open items, for the reader's line */
  /** plan 210 (iteration 2): with `include`, that item too whatever its state (a history line opened: its closed item) */
  "dated.ofThread": m<{ rows: DatedRow[] }>()(z.object({ threadId: id, include: datedId.optional() })),
  /** plan 239: `limit`, stopped by the day's guard or the monthly ceiling (its message says which), not by the provider */
  "dated.status": m<{ blockedBy: { kind: AiErrorKind; message: string; i18n?: I18nRef; limit?: "daily" | "monthly" } | null }>()(empty),
  /** the 14-day check: how many, and what it would cost; then the yes */
  /**
   * Plan 249: What matters in the user's words. Renderer only, never MCP (the words can hold names and addresses). `save`
   * compiles them with the user's provider and saves against `revision` (another window's save since: `stale`); empty
   * words are a Clear. `clear` needs no AI; its Undo puts the words and their rules back.
   */
  "whatMatters.words": m<WhatMattersWordsState>()(empty),
  "whatMatters.words.draft": m<{ kept: boolean }>()(z.object({ text: z.string().max(PREFERENCES_TEXT_MAX), seq: z.number().int().min(0) })),
  "whatMatters.words.save": m<{ preferences: WhatMattersPreferences } | { stale: true; preferences: WhatMattersPreferences }>()(z.object({ text: z.string().max(PREFERENCES_TEXT_MAX), revision: z.number().int().min(0) })),
  "whatMatters.words.clear": m<{ preferences: WhatMattersPreferences; undoId: string | null } | { stale: true }>()(z.object({ revision: z.number().int().min(0) })),
  "whatMatters.words.undoClear": m<{ preferences: WhatMattersPreferences } | { stale: true }>()(z.object({ undoId: z.string().min(1).max(64), revision: z.number().int().min(0) })),
  /** how many of the last 14 days' messages the show rules may want, and the tokens reading them would take (null: no show rule) */
  "whatMatters.words.lookOffer": m<{ offer: { count: number; usd: number | null; revision: number; looked: boolean } | null }>()(empty),
  /** the yes, for the words the offer was counted for (`revision`); words saved since: `stale`, offered again */
  "whatMatters.words.look": m<{ queued: number } | { stale: true }>()(z.object({ revision: z.number().int().min(0) })),
  /** plan 210 (iteration 4): what's muted in What matters, newest first; never MCP */
  "dated.mutes": m<{ mutes: DatedMute[] }>()(empty),
  /** after Remove on this item: what its snack offers to mute, once per kind from a sender (iteration 5: a pair) or per automated sender (null: nothing) */
  "dated.muteOffer": m<{ offer: MuteOffer | null }>()(z.object({ id })),
  /** null: muted already; at the bound, or a new sender or pair someone you have written to, refused in words. `at`: an Unmute’s Undo puts it back where it was */
  "dated.mute": m<{ mute: DatedMute | null }>()(z.object({ on: z.enum(["sender", "kind", "pair"]), key: z.string().trim().min(1).max(340), name: z.string().max(2000).optional(), at: z.number().int().optional() })),
  "dated.unmute": m<{ mute: DatedMute | null }>()(z.object({ on: z.enum(["sender", "kind", "pair"]), key: z.string().trim().min(1).max(340) })),

  // plan 141. All renderer-only: none of these is in MCP_ALLOWED, since a question and its answers are mail content.
  /**
   * A question: the answer's text streams to this connection as `aiAsk` events, cancellable with `ai.cancel`.
   * `conversationId`: a follow-up.
   */
  /** plan 382 (Astra's review, 2): `accounts`, a space's Ask: only they're named, searched, recalled and looked in for older mail */
  /** plan 446: `tasks`, the client shows tasks (choices, a handoff to the composer, a reminder's Undo); without it, questions and filings only */
  "ai.ask": m<AiAskResult>()(z.object({ requestId, question: z.string().trim().min(1).max(ASK_QUESTION_MAX), conversationId: id.optional(), timezone: z.string().min(1).max(100), accounts: spaceAccounts.optional(), tasks: z.boolean().optional() }), { timeoutMs: ASK_RPC_TIMEOUT_MS }),
  /** plan 446: the answer to a task's choice, by its single-use token; the task goes on from where it asked (a new `requestId`, for Stop) */
  "ai.askChoose": m<AiAskResult>()(z.object({ requestId, token: z.string().min(1).max(64), selection: z.union([z.object({ optionId: z.string().min(1).max(64) }), z.object({ email: z.string().trim().min(3).max(320) })]) }), { timeoutMs: ASK_RPC_TIMEOUT_MS }),
  /** The user's own servers look further back for this turn's question; one more answer comes of it. Only on a click. */
  "ai.askOlder": m<AiAskResult>()(z.object({ requestId, conversationId: id, turnId: id, timezone: z.string().min(1).max(100), accounts: spaceAccounts.optional() }), { timeoutMs: 300_000 }),
  /**
   * Plan 145: what needs you. Local, and live: asked again as things change. Plan 210 (iteration 2): a row per item; `held`,
   * the rows (their ids) the feed keeps in place while open or checked, which are never a history line.
   */
  // plan 210: with `history`, the history's first page too, or down to and including `through` (a reload keeping its depth)
  /** plan 326: `accounts`, a space's What matters (its rows, numbers, history and digest lines) */
  "today.list": m<TodayList>()(z.object({ held: z.array(feedRowId).max(500).default([]), history: z.object({ through: historyKey.nullable() }).optional(), accounts: spaceAccounts.optional() })),
  /** plan 210: the history's lines strictly after `after`, at most `limit`; held rows are left out as the list leaves them */
  /**
   * Plan 210 (iteration 4): Hand to…: the item as it was seen, resolved as an act on its row would be (its members, what a
   * promise of it answers), with the message its forward forwards and the item's words and day (null: none named) for its
   * line. Nothing changes until that forward's send is confirmed
   */
  // plan 210 (iteration 4, merge): `with`, a reply's row's other promises (`TodayWhy.with`), handed with it as its Done takes them
  // round 14's faults: `timed` and `partOfDay`, so the line says "by today 1:00 PM" or "by tomorrow morning", not the day alone
  "today.handoff": m<{ threadId: number; messageId: number; items: HandoffItem[]; text: string; dueAt: number | null; timed: boolean; partOfDay: NonNullable<DatedRow["partOfDay"]> | null }>()(z.object({ source: z.enum(["dated", "promise"]), id, revision: z.number().int().min(0), with: z.array(z.object({ source: z.literal("promise"), id, revision: z.number().int().min(0) })).max(FOLLOWUP_REPLY_MAX).optional() }).strict()),
  "today.history": m<TodayHistoryPage>()(z.object({ after: historyKey, limit: z.number().int().min(1).max(100).default(HISTORY_PAGE), held: z.array(feedRowId).max(500).default([]), accounts: spaceAccounts.optional() })),
  "today.digest": m<DigestRow | null>()(z.object({ day: z.string().max(10).optional(), accounts: spaceAccounts.optional() })),
  /** a person's try again */
  "today.digestRetry": m<{ ok: true }>()(empty),
  /** only the rows named, and each only if it's still as the page listed it. Undo is `threads.undo`. */
  "today.digestArchive": m<{ undoId: number | null; archived: number; /** plan 161, pass 2: exactly which, so the page hides only these */ archivedIds: number[]; changed: number; spared: number }>()(z.object({ items: z.array(z.object({ threadId: id, lastDate: z.number(), messageCount: z.number().int(), /** plan 166: a sender said not to be a newsletter meanwhile is left alone */ fromEmail: z.string().max(320).optional(), /** plan 235: the page showed it read and the person ticked it: read mail goes too */ read: z.literal(true).optional() })).max(200), jobId: z.string().min(1).max(64).optional() }), { timeoutMs: 120_000 }),
  /**
   * Plan 166: "Not a newsletter": this sender stays out of every digest and Automated mail, on this machine. No model,
   * no check. `at` puts back an entry an Undo took off, where it was. `evicted`: the oldest, dropped at the cap.
   */
  "today.notNewsletter": m<{ added: NotNewsletter[]; evicted: NotNewsletter[] }>()(z.object({ /** plan 235: one or several (a page's ticked rows); one listed already adds nothing */ senders: z.array(z.object({ email: z.string().trim().min(3).max(320), /** kept to its first 200 characters */ name: z.string().max(2000) })).min(1).max(DIGEST_CANDIDATES_MAX) })),
  /**
   * Plan 419: Not a newsletter, named by the conversations: each one's classified sender (its `newsletter_from`, with that
   * message's name) goes on plan 166's list. The same answer as `today.notNewsletter`, so its Undo is `today.notNewslettersUndo`
   */
  "today.notNewsletterThreads": m<{ added: NotNewsletter[]; evicted: NotNewsletter[] }>()(z.object({ threadIds: z.array(id).min(1).max(DIGEST_CANDIDATES_MAX) })),
  /** Plan 166: let a sender back in. `id`: only that entry */
  "today.newsletterAgain": m<{ removed: NotNewsletter | null }>()(z.object({ email: z.string().trim().min(3).max(320), id: z.string().min(1).max(400).optional() })),
  /**
   * Plan 166: an Undo, in one unit (Codex review): take off the entries it added (those only, by `id`) and put back
   * what it took off or the cap dropped, each as it was. Putting back may go past the cap by what it restores.
   */
  "today.notNewslettersUndo": m<{ restored: number }>()(z.object({ remove: z.array(z.object({ email: z.string().max(320), id: z.string().min(1).max(400) })).max(DIGEST_CANDIDATES_MAX).optional(), restore: z.array(z.object({ id: z.string().min(1).max(400), email: z.string().trim().min(3).max(320), name: z.string().max(2000), at: z.number().int() })).max(DIGEST_CANDIDATES_MAX + NOT_NEWSLETTERS_OVER).default([]) })),
  /** Plan 166: the senders kept out, newest first: Settings → AI → Newsletter digest */
  "today.notNewsletters": m<{ senders: NotNewsletter[] }>()(empty),
  // plan 240: senders always shown in What matters. Renderer-only (not in MCP_ALLOWED): the menus, Settings and Undo's
  /** newest first */
  "today.shownSenders": m<{ senders: ShownSender[] }>()(empty),
  /** "Always show in What matters". `id` and `at`: a Stop's Undo puts back that same entry. `unmuted`: the sender mute it ended */
  "today.showSender": m<{ added: ShownSender | null; unmuted: DatedMute | null }>()(z.object({ email: z.string().trim().min(3).max(320), /** kept to its first 200 characters */ name: z.string().max(2000), id: z.string().min(1).max(400).optional(), at: z.number().int().optional() })),
  /** "Stop always showing". `id`: only that entry (a Show's Undo); `mute`: the sender mute that Show ended, put back as it was */
  "today.stopShowingSender": m<{ removed: ShownSender | null }>()(z.object({ email: z.string().trim().min(3).max(320), id: z.string().min(1).max(400).optional(), mute: z.object({ name: z.string().max(2000), at: z.number().int() }).optional() })),
  // plan 278: your word on who is a person. Renderer-only (not in MCP_ALLOWED): the sender's menu, Settings and Undo's
  /** newest first */
  "people.rules": m<{ rules: PersonRule[] }>()(empty),
  /** "Counts as a person: Always / Never". `prior`: the rule it replaced (its Undo puts it back); `set` null: that rule already */
  "people.setRule": m<{ set: PersonRule | null; prior: PersonRule | null }>()(z.object({ email: z.string().trim().min(3).max(320), /** kept to its first 200 characters */ name: z.string().max(2000), person: z.boolean() })),
  /** "Automatically": the rule gone. `id`: only that entry */
  "people.removeRule": m<{ removed: PersonRule | null }>()(z.object({ email: z.string().trim().min(3).max(320), id: z.string().min(1).max(400).optional() })),
  /** An Undo: the sender's rule becomes `to` (none when null) only while it's still `expect` (an entry's id, or none) */
  "people.restoreRule": m<{ restored: boolean }>()(
    z.object({
      email: z.string().trim().min(3).max(320),
      expect: z.string().min(1).max(400).nullable(),
      to: z.object({ id: z.string().min(1).max(400), email: z.string().trim().min(3).max(320), name: z.string().max(2000), person: z.boolean(), at: z.number().int() }).nullable(),
    }),
  ),
  /**
   * Plan 144: a conversation that waits for an answer stayed open. It reads the switch, the thread and what's stored
   * again, whatever the window thought, and goes on in `aiReply`. Never MCP. Nothing is ever sent from here.
   */
  "ai.prepareReply": m<AiPrepareReply>()(z.object({ threadId: id, accountId: id, sendAs: senderRef.optional(), to: z.array(address).max(MAX_RECIPIENTS), cc: z.array(address).max(MAX_RECIPIENTS).default([]), answeringMessageId: id.optional(), timezone: z.string().min(1).max(100) })),
  /** the window went elsewhere: before the first word it stops, after it it finishes and is kept */
  "ai.replyLeave": m<{ ok: true }>()(z.object({ threadId: id })),
  /** Stop, or the person asked for something else */
  "ai.replyStop": m<{ ok: true }>()(z.object({ threadId: id, dismiss: z.boolean() })),
  /** Conditional on the row as it was seen. Null: refused, and the row isn't what it was. `to` and `cc`: who a reply goes to now. */
  "ai.replyAct": m<PreparedReply | null>()(z.object({ threadId: id, sendAs: senderRef.optional(), rowId: z.string().min(1).max(64), revision: z.number().int().min(0), action: z.enum(["use", "restore", "dismiss", "undismiss"]), to: z.array(address).max(MAX_RECIPIENTS).default([]), cc: z.array(address).max(MAX_RECIPIENTS).default([]), timezone: z.string().min(1).max(100).default("UTC") })),
  "ai.replyStatus": m<{ blockedBy: { kind: AiErrorKind } | null }>()(empty),
  /**
   * Plan 161: which phrases of a sentence (after "from" or "de") name someone who has written to you, from the
   * autocomplete index (exact tokens, in memory; no model). `ready: false`: the index isn't there yet, and nobody's named.
   */
  "senders.named": m<{ named: string[]; ready: boolean }>()(z.object({ phrases: z.array(z.string().trim().min(1).max(100)).min(1).max(4) }), { timeoutMs: 5000 }),
  /**
   * Plan 143: a sentence into a preview. It only reads: nothing changes until `ai.actionApply`, from the connection that saw it.
   * Plan 446 §3.7: `accounts`, the window's space, is the preview's scope: what it plans with, finds and acts on.
   */
  "ai.actionStart": m<AiActionStart>()(z.object({ requestId, sentence: z.string().trim().min(1).max(ASK_QUESTION_MAX), conversationId: id.optional(), timezone: z.string().min(1).max(100), accounts: spaceAccounts.optional() }), { timeoutMs: 300_000 }),
  "ai.actionPage": m<{ items: ThreadSummary[]; total: number; unticked: number[]; tags: [number, ActionRowTag][] }>()(z.object({ previewId: z.string().min(1).max(64), offset: z.number().int().min(0), limit: z.number().int().min(1).max(500), leftOut: z.boolean() })),
  "ai.actionToggle": m<ActionPreviewInfo>()(z.object({ previewId: z.string().min(1).max(64), threadId: id, included: z.boolean() })),
  "ai.actionIncludeSkipped": m<ActionPreviewInfo>()(z.object({ previewId: z.string().min(1).max(64), included: z.boolean() })),
  /** Senders and subjects, never a body, to see which rows don't fit: it can only remove. */
  "ai.actionCheck": m<AiActionCheck>()(z.object({ previewId: z.string().min(1).max(64), requestId, skip: z.boolean().optional() }), { timeoutMs: 300_000 }),
  /** Plan 446 §3.7: `accounts`, the window's space now, can only narrow the preview's scope (an account that left it is left alone). */
  "ai.actionApply": m<AiActionApplied>()(z.object({ previewId: z.string().min(1).max(64), jobId: z.string().min(1).max(64).optional(), future: z.boolean(), accounts: spaceAccounts.optional() }), { timeoutMs: 600_000 }),
  /** Between slices: what committed stays, with its Undo. */
  "ai.actionStop": m<{ ok: true }>()(z.object({ previewId: z.string().min(1).max(64) })),
  "ai.actionCancel": m<{ ok: true }>()(z.object({ previewId: z.string().min(1).max(64) })),
  "ai.actionUndo": m<{ restored: number }>()(z.object({ token: z.string().min(1).max(32), jobId: z.string().min(1).max(64).optional() }), { timeoutMs: 600_000 }),
  /** Previous AI questions: newest first, at most 100. */
  /** plan 382: with `accounts`, a space's: only conversations that drew on nothing outside them */
  "ai.askHistory": m<AskConversationSummary[]>()(z.object({ accounts: spaceAccounts.optional() }).strict()),
  /** A saved conversation, with no request. Null: it's gone. */
  "ai.askConversation": m<{ turns: AskTurn[]; sources: Record<number, AskSourceView>; older: AskOlderOffer } | null>()(z.object({ conversationId: id })),
  "ai.askSources": m<Record<number, AskSourceView>>()(z.object({ messageIds: z.array(id).max(ASK_SOURCES_MAX) })),
  "ai.askDelete": m<{ ok: true }>()(z.object({ conversationId: id })),
  "ai.askRestore": m<{ ok: true }>()(z.object({ conversationId: id })),

  // plan 133. All renderer-only: none of these is in MCP_ALLOWED. The contract's described in the plan's last section.
  /**
   * A draft, streamed to this connection as `aiCompose` events; cancellable with `ai.cancel`. `session`: one draft's
   * refinement session: a second call in it with the same sources and settings assembles nothing.
   */
  "ai.compose": m<AiComposeResult>()(
    z.object({
      requestId,
      session: z.string().min(1).max(64),
      accountId: id,
      sendAs: senderRef.optional(),
      kind: z.enum(["reply", "new"]),
      threadId: id.optional(),
      /** the message being answered, or a forward's; default: the thread's newest not from the user */
      answeringMessageId: id.optional(),
      /**
       * Plan 446: a writer handoff's space. The account, the thread and every reference must be in it, and borrowed
       * profiles, the merged voice and history keep to it. Absent: every account.
       */
      accounts: spaceAccounts.optional(),
      /** plan 446: messages the draft draws on (a summary's sources), re-read as reference mail; never in the instruction */
      sourceMessageIds: z.array(id).max(WRITING_REFERENCES_MAX).optional(),
      to: z.array(address).max(MAX_RECIPIENTS),
      cc: z.array(address).max(MAX_RECIPIENTS).default([]),
      subject: z.string().max(998).default(""),
      needsSubject: z.boolean().default(false),
      /** what to say; empty answers what the thread needs */
      instruction: z.string().max(WRITING_ONE_OFF_MAX).default(""),
      /** words already in the body: what the author means to say */
      draft: z.string().max(100_000).optional(),
      /** plan 351: the text of the signature the draft will be sent with (null: none); absent: the account's default for `kind` */
      signature: z.string().max(SIGNATURE_TEXT_MAX).nullable().optional(),
      /** the text being refined, for Regenerate-with-changes, "Shorter" and the like */
      previousDraft: z.string().max(100_000).optional(),
      /**
       * Plan 339: the answer they picked on a ready reply's pill: the reply is written to give it. Data, never an
       * instruction: its words are a summary of their choice, and no language is read from them.
       */
      decision: z.object({ kind: z.enum(REPLY_ANSWER_KINDS), label: z.string().min(1).max(REPLY_ANSWER_LABEL_MAX) }).optional(),
      attachments: z.array(z.string().max(300)).max(100).optional(),
      /** IANA name, from the renderer: a backend has no idea what day it is for the user */
      timezone: z.string().max(64).default("UTC"),
      /**
       * Plan 163: their own email with gaps to fill, not a draft to write: the text as the editor's blocks read, and the
       * gaps in it (in order, apart). Streams `aiFill` events, and the result has `fills`.
       */
      fill: z
        .object({
          text: z.string().max(BODY_READ_MAX),
          gaps: z.array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) })).min(1).max(FILL_GAPS_MAX),
        })
        // i18n-ignore: a malformed request from our own renderer, refused at the boundary; never shown to the user
        .refine((f) => f.gaps.every((g, i) => g.from < g.to && g.to <= f.text.length && (i === 0 || f.gaps[i - 1]!.to <= g.from)), { message: "gaps must be in order, apart, and in the text" })
        .optional(),
    }),
    { timeoutMs: 300_000 },
  ),
  /**
   * Plan 163: what someone typed, read by the fast model when local rules can't tell: an instruction or the email, and
   * which of the spots that may be gaps are. Sends what they typed and nothing else.
   */
  "ai.readDraft": m<{ kind: "instruction" | "email"; gaps: number[] }>()(
    z.object({
      requestId,
      text: z.string().max(WRITING_ONE_OFF_MAX * 4),
      maybe: z.array(z.object({ from: z.number().int().min(0), to: z.number().int().min(0) })).max(FILL_GAPS_MAX),
      /** plan 211: the draft's account and conversation: an account with AI off reads nothing */
      accountId: id.optional(),
      threadId: id.optional(),
    }),
    { timeoutMs: 30_000 },
  ),
  /**
   * Plan 434 (revision), renderer-only: which of the files the user sent a reply's asker their message asks for (`index`
   * into `files`), read by a small model. The files are named by id: the backend reads them through the store's own rule.
   */
  "ai.fileAsk": m<{ index: number | null }>()(
    z
      .object({
        accountId: id,
        replyTo: id,
        threadId: id,
        /** when the asker wrote it (ms) */
        asked: z.number().int().min(0),
        /** what the asker wrote, without the history they quote */
        text: z.string().min(1).max(4000),
        files: z.array(z.object({ messageId: id, partId: id }).strict()).min(1).max(20),
      })
      .strict(),
    { timeoutMs: 30_000 },
  ),
  /** Lets a session's snapshot go (the draft closed, the strip went). */
  "ai.composeEnd": m<{ ok: true }>()(z.object({ session: z.string().min(1).max(64) })),
  /**
   * Where a sentence's draft goes (§5). `waitForContacts`: call again with it after a `wait` decision: it answers
   * once the contact index is warm, so there's nothing to poll. Sends the instruction and matched names at most.
   */
  "ai.resolveIntent": m<AiIntentResult>()(
    z.object({
      requestId,
      instruction: z.string().max(WRITING_ONE_OFF_MAX),
      surface: z.discriminatedUnion("kind", [z.object({ kind: z.literal("thread"), threadId: id }), z.object({ kind: z.literal("list") }), z.object({ kind: z.literal("draft"), recipients: z.array(address).max(MAX_RECIPIENTS) })]),
      accountId: id.optional(),
      waitForContacts: z.boolean().optional(),
    }),
    { timeoutMs: 120_000 },
  ),
  /** The feature's settings opened: from here on the local learner may run. */
  "writing.activate": m<{ ok: true }>()(empty),
  "writing.prefs.get": m<WritingPrefs>()(empty),
  /** A patch: `account.prefs` null forgets that account's settings. */
  "writing.prefs.set": m<WritingPrefs>()(
    z.object({
      global: z.object({ enabled: z.boolean().optional(), instructions: writingInstructions.optional(), useSentMail: z.boolean().optional() }).optional(),
      account: z.object({ accountId: id, prefs: z.object({ prepareReplies: z.boolean().optional(), instructions: writingInstructions.optional(), useGeneral: z.boolean().optional(), useSentMail: z.boolean().optional() }).nullable() }).optional(),
    }),
  ),
  "writing.profiles.list": m<{ items: WritingProfileView[]; next: { scopeKey: string; language: string } | null; status: WritingStatus }>()(
    z.object({ scope: z.enum(["you", "account", "domain", "person"]).optional(), accountId: id.optional(), after: z.object({ scopeKey: scopeKeyParam, language: profileLanguage }).optional(), limit: z.number().int().min(1).max(200).default(100) }),
  ),
  /** Pins the profile: a later pass counts what's new and offers "Update" instead of overwriting. */
  "writing.profiles.edit": m<WritingProfileView>()(
    z.object({
      scopeKey: scopeKeyParam,
      language: profileLanguage.default(""),
      phrases: z.array(z.string().max(200)).max(40).optional(),
      /** greetings and sign-offs as typed, with their share of mail */
      greetings: z.array(z.object({ text: z.string().max(200), share: z.number().min(0).max(1) })).max(10).optional(),
      signOffs: z.array(z.object({ text: z.string().max(200), share: z.number().min(0).max(1) })).max(10).optional(),
      judgment: z.object({ traits: z.object({ formality: z.number().int().min(1).max(5), warmth: z.number().int().min(1).max(5), directness: z.number().int().min(1).max(5), detail: z.number().int().min(1).max(5), humor: z.number().int().min(0).max(2) }), notes: z.array(z.string().max(200)).max(8) }).nullable().optional(),
    }),
  ),
  /** Unpins and rebuilds it from mail. Plan 161: `undo` puts back exactly what went, through `writing.profiles.restore`, while this backend runs (a bounded few) */
  "writing.profiles.reset": m<{ ok: true; undo: string }>()(z.object({ scopeKey: scopeKeyParam, language: profileLanguage.optional() })),
  "writing.profiles.restore": m<{ ok: true; restored: boolean }>()(z.object({ undo: z.string().max(64) })),
  /** Counts again from mail, one account or all; nothing is overwritten that's pinned. */
  "writing.profiles.rebuild": m<{ ok: true }>()(z.object({ accountId: id.optional() })),
  /** Clear all: every profile, generation, study record and checkpoint; it sleeps until the feature is used again. */
  "writing.profiles.clear": m<{ ok: true }>()(empty),
  /**
   * "Study my style": the model step runs at once, in the background, through the limiter's `voice` task (`aiStudy`
   * events, cancellable with `ai.cancel`). No per-use consent (plan 131): the button's hint says what goes.
   */
  "writing.studyStyle": m<WritingStudyResult>()(z.object({ requestId }), { timeoutMs: 120_000 }),
  /** §8: model text went into a draft: its provenance from now until it's sent. False: that draft or generation is gone. */
  "writing.commitGeneration": m<{ ok: boolean }>()(z.object({ accountId: id, draftId: id, draftGeneration: z.string().max(64), address: z.string().max(320), text: z.string().max(GENERATION_TEXT_MAX) })),

  "identity.get": m<OwnerIdentity | null>()(empty),
  "identity.changeOwner": m<OwnerIdentity>()(z.object({ accountId: id, password: z.string().min(1).max(1000).optional() }), { timeoutMs: 300_000 }),

  /**
   * The MCP endpoint: whether this host can run it, whether the user turned agents on, whether it is listening now
   * (on but not running: it couldn't start), how many agents are connected, since when the token is valid.
   */
  /** plan 299, agents only: what needs the user (What matters' rows, what they wait for and are owed), read only */
  "agents.needsYou": m<import("../agents").AgentNeeds>()(empty),
  "agents.status": m<{ available: boolean; enabled: boolean; running: boolean; connected: number; tokenSince: number | null }>()(empty),
  /** A new token in the token file; agents connected now are cut off and must read it again. */
  "agents.rotateToken": m<{ disconnected: number; tokenSince: number }>()(empty),

  "ops.recipientReceipts": m<{ opId: string; createdAt: number; count: number; parts: number; state: "pending" | "accepted"; retired: boolean; childOpId: string | null; sourceAvailable: boolean; outcomeUncertain: boolean; nativeSmtp?: boolean; settled?: boolean }[]>()(z.object({ accountId: id })),
  "ops.recipientReceiptPart": m<string | null>()(z.object({ opId: z.string().uuid(), kind: z.enum(["envelope", "outcomes"]), index: z.number().int().min(0).max(3000) })),
  "ops.recoverRejectedRecipients": m<{ opId: string }>()(z.object({ opId: z.string().uuid() })),
  "ops.forgetRecipientReceipt": m<{ ok: true }>()(z.object({ opId: z.string().uuid() })),
  "ops.sentCopies": m<import("../send-copy").SentCopyInfo[]>()(z.object({ accountId: id })),
  "ops.repairSentCopy": m<{ copy: import("../send-copy").SentCopyState }>()(z.object({ opId: z.string().uuid() }), { timeoutMs: 120_000 }),
  "ops.forgetSentCopy": m<{ ok: true }>()(z.object({ opId: z.string().uuid() })),
  "ops.list": m<OpInfo[]>()(empty),
  /** plan 392: `sent`: a retried send was found sent (in the account's mail or on its server) and marked so, not sent again */
  "ops.resolveUnknown": m<{ ok: true; sent?: true }>()(
    z.object({ opId: z.string().uuid(), resolution: z.enum(["markSent", "retry", "discard"]) }),
  ),
  /**
   * Sync now. "user" ("Retry now", every account or one): the retry schedule starts over and ops
   * waiting for the network go. "focus" (a window regained focus): offline accounts only, at most
   * every 15 s (plan 20). `wait` (the phone's pull to refresh, plan 400): answers once the passes it started have ended,
   * or after a bound, with how many of their accounts ended in an error or offline.
   */
  "sync.now": m<{ ok: true; failed?: number }>()(z.object({ accountId: id.optional(), reason: z.enum(["user", "focus"]).default("user"), wait: z.boolean().optional() })),
  /** plan 451: the syncing's details for a report (the phone's connection line, long-pressed). Renderer-only. */
  "sync.details": m<SyncDetails>()(empty),
  /**
   * Plan 191, agents only: wait up to `waitSeconds` for new mail on one account whose sender has `from` and subject
   * has `subject` in it (any case; neither: any), outside Spam and Trash. Ends at the first such mail, or with none.
   * 45 s at most: clients' tool calls time out at 60 s (Codex's documented default).
   */
  "sync.agentWait": m<{ items: import("../agents").AgentArrival[]; waitedMs: number; checks: "quick" | "push" | "poll" }>()(
    z.object({ accountId: id, from: z.string().max(320).optional(), subject: z.string().max(300).optional(), waitSeconds: z.number().int().min(5).max(45).default(30) }).strict(),
    { timeoutMs: 60_000 },
  ),
  /**
   * Plan 176: this window gained or lost focus. For a minute after a focus, accounts without push (Gmail) are
   * checked every 5 s while a Terno window has focus.
   */
  "sync.focus": m<{ ok: true }>()(z.object({ focused: z.boolean() })),
  /** the web page's online/offline events (desktop's main tells the backend directly) */
  "sync.network": m<{ ok: true }>()(z.object({ online: z.boolean() })),

  /** plan 22: the icons for addresses on screen; an address missing from the answer is on its way (the `icons` event) */
  "icons.lookup": m<Record<string, IconAnswer>>()(z.object({ emails: z.array(z.string().max(320)).max(200) })),
  /** plan 22: icons' bytes as data: URLs (null: gone) */
  "icons.data": m<Record<string, string | null>>()(z.object({ ids: z.array(z.string().max(300)).max(50) })),
  /** plan 22: "Forget saved icons" */
  "icons.forget": m<{ ok: true }>()(empty),
  /**
   * Plan 328: the photos of the people on screen (a person's avatar is their photo or their initials, never a website's
   * icon), answered from memory at once; null: none. Kept apart from `icons.lookup`, so one address can be a person in
   * one place and a sender in another.
   */
  "icons.people": m<Record<string, IconRef | null>>()(z.object({ emails: z.array(z.string().max(320)).max(200) })),
  /**
   * Plan 328: turns Photos from Contacts on: macOS asks first (outside the settings queue), and the switch goes on only
   * when access is granted and nothing turned it off meanwhile. Refused where no source is installed.
   */
  // macOS's prompt waits for the person: far longer than a call's usual deadline (Codex code review)
  "contactPhotos.enable": m<{ access: ContactsAccess; settings: AppSettings }>()(empty, { timeoutMs: 600_000 }),
} as const;

export type Contract = typeof contract;
export type MethodName = keyof Contract;
export type ParamsOf<M extends MethodName> = z.input<Contract[M]["params"]>;
export type ParsedParamsOf<M extends MethodName> = z.output<Contract[M]["params"]>;
export type ResultOf<M extends MethodName> = Contract[M]["__result"];

export interface Events {
  /** Data changed. threadIds empty + views true => refetch everything visible. */
  /** plan 195: `arrived`, the threads live mail just came to (never a first sync, a backfill or an undo: those only change) */
  /** plan 425: `background`, only a download's slices or its bodies (plan 547) changed: nothing the user did or opened, no live mail; the screens hear those gathered (`@terno/client/batch-changes`) */
  changed: { threadIds: number[]; views: boolean; arrived?: number[]; background?: true };
  counts: Counts;
  accounts: Account[];
  categories: Category[];
  /** plan 68: the folders of every account, when an account's list changed */
  folders: Folder[];
  /** plan 107: sent right before the `folders` its change produced: where a renamed folder went (the view and favorites follow) */
  foldersRenamed: FolderRename[];
  /** plan 107: the favorites below Starred, as the backend now keeps them, whenever it changed them (every window follows a newer revision) */
  favoriteFolders: FavoriteFoldersSnapshot;
  /** plan 326: the spaces, whenever they changed (every window follows a newer revision) */
  spaces: SpacesSnapshot;
  op: OpInfo;
  recipientReceiptRetired: { opId: string };
  owner: OwnerIdentity | null;
  /** plan 298: the plan or the purchase changed (paid, signed in, Pro started or ended, Terno AI's yes); never MCP */
  plan: PlanState;
  /** plan 348: settings another device changed were applied here: every window takes them (never MCP) */
  settings: AppSettings;
  /** plan 320: Settings → My Account → Devices changed (a pairing's step, a device added or removed, a switch); never MCP */
  devices: DevicesState;
  /** plan 304: Terno's code, found in the owner's mailbox, to the one window watching for it; null: the watch is over */
  proCode: { code: string | null };
  /** progress of a scope action (threads.actScope / undoScope, categories.addScope), at most ~10 per second */
  bulkProgress: { jobId: string; done: number; total: number };
  /** drafts were added outside this window (an import, a scheduled send given back): reload them */
  /** plan 299: `agent`, a draft an agent saved or deleted (`removed`: the ids it deleted) */
  drafts: { reason: "import" | "scheduled" | "agent" | "sender"; removed?: number[] };
  /** the engine filed new mail on its own (coalesced per category, at most every 30 s) */
  categorized: { categoryId: number; threadIds: number[]; by: "auto" };
  /**
   * plan 22: icons that arrived for addresses asked about; `reset`: forget every icon (turned off, forgotten); plan 328:
   * `photosGone`, the contacts' photos were purged: drop them now, never drawn until an answer comes
   */
  icons: { icons: Record<string, IconAnswer>; reset?: boolean; photosGone?: true };
  /** plan 41: important new mail, for a host that shows notifications from the page (the web; desktop main shows its own) */
  notify: MailNotice;
  /** plan 87: the reminders changed, or one came due */
  reminders: RemindersSnapshot;
  /** plan 179: the pins changed (pinned, unpinned, put away, merged or gone with their conversation) */
  pins: PinsSnapshot;
  /** plan 94: the scheduled sends changed (scheduled, sent, failed) */
  scheduled: ScheduledSnapshot;
  /** plan 182: one went (a hold's end, a scheduled moment): the copy it became; never MCP */
  scheduledSent: ScheduledSent;
  /** plan 116: the forwards changed (made, cancelled, held, sent, failed) */
  forwards: import("../forwarding").ForwardSnapshot;
  /** plan 351: the signatures, whenever they changed; never MCP */
  signatures: Signature[];
  /** plan 321 §5: forwarding where categories and filters sync changed (a home, a take-over, an approval); never MCP */
  forwardSync: import("../forwarding").ForwardSyncState;
  /**
   * plan 103: a long sync's progress, at most every 2 s an account; null: it's over. Its own event (only the sync
   * card listens): the accounts event would re-render everything that reads accounts (the reader, the composer).
   * The account's syncState keeps the last one saved (at a chunk's end), for a window that opens meanwhile.
   */
  syncProgress: { accountId: number; progress: import("../types").SyncProgress | null };
  /** plan 132: a thread's summary is ready, for an open reader (only to the renderer and dev: never MCP) */
  aiSummary: { threadId: number };
  /** plan 142: what's active, for the windows; never MCP */
  followups: FollowupsSnapshot;
  /** plan 142: it stopped reading, or it's going again */
  followupsStatus: { blockedBy: { kind: AiErrorKind; message: string } | null };
  /** plan 145: the digest moved on: never MCP */
  todayDigest: { day: string };
  /** plan 204: what Today holds changed by itself (an item read, settled, acted on, or the clock): never MCP */
  /** plan 470: `replied`, a reply of yours confirmed sent there: its open row is let go when the list no longer has it (the user finished it) */
  todayChanged: { replied?: number };
  /** plan 240: the senders always shown in What matters, newest first (every window's menus) */
  shownSenders: { senders: ShownSender[] };
  /** plan 278: your word on who is a person, newest first (every window's menus and Settings) */
  personRules: { rules: PersonRule[] };
  /** plan 475: the calendars or their events changed (Calendar on): what's shown reads its range again */
  calendar: import("../calendar").CalendarState;
  /** plan 234: the learned-filter offers may have changed (an action of the user's kept, an offer answered, a learned filter deleted): never MCP */
  learningChanged: Record<string, never>;
  /** plan 282: something was put away, or the Inbox's line was seen in a window: never MCP */
  /** plan 282: something put away, or seen (`rules`: a rule changed, so what Put away says about rules may have) */
  putAwayChanged: { rules?: boolean };
  /** plan 204: the dated reader stopped, or it's going again */
  datedStatus: { blockedBy: { kind: AiErrorKind; message: string; i18n?: I18nRef; limit?: "daily" | "monthly" } | null };
  /** plan 249: What matters in the user's words: the record, the draft and the background work's status */
  whatMattersWords: WhatMattersWordsState;
  /** plan 144: a prepared reply as it comes, only to the windows reading that conversation; never MCP */
  aiReply: AiReplyEvent;
  /** plan 143: a preview's count as it grows, or why it ended; only to the connection that asked */
  aiAction: AiActionEvent;
  /** plan 141: an answer as it comes, only to the connection that asked */
  aiAsk: AiAskEvent;
  /** plan 298: Terno AI started, ended, got the user's yes or paused: the AI settings as every gate now reads them; never MCP */
  aiSettings: { ai: AiSettings };
  /** plan 141: these conversations went (all of them: null): no window keeps showing them */
  aiAskGone: { conversationIds: number[] | null };
  /** plan 133: a stream's text so far, only to the connection that asked: append it */
  aiCompose: AiComposeDelta;
  /** plan 163: one gap's fill so far, whole, and whether it's finished; only to the connection that asked */
  aiFill: AiFillDelta;
  /** plan 133: the style study's progress, only to the connection that asked */
  aiStudy: AiStudyProgress;
}
export type EventName = keyof Events;
