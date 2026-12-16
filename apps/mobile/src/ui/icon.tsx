import { SymbolView } from "expo-symbols";

/**
 * The phone's icons (plan 375, Neon's review, 10): one name each, an SF Symbol on iOS and its Material Symbol on Android,
 * so a screen never names a platform's glyph. Decoration: the control around one says what it does.
 */
const ICONS = {
  check: { ios: "checkmark", android: "check" },
  done: { ios: "checkmark.circle", android: "check_circle" },
  later: { ios: "clock", android: "schedule" },
  tomorrow: { ios: "sunrise", android: "wb_twilight" },
  remove: { ios: "minus.circle", android: "do_not_disturb_on" },
  open: { ios: "arrow.up.right.square", android: "open_in_new" },
  newsletters: { ios: "newspaper", android: "newspaper" },
  next: { ios: "chevron.right", android: "chevron_right" },
  back: { ios: "chevron.left", android: "arrow_back" },
  copy: { ios: "doc.on.doc", android: "content_copy" },
  up: { ios: "chevron.up", android: "expand_less" },
  down: { ios: "chevron.down", android: "expand_more" },
  calendar: { ios: "calendar", android: "calendar_today" },
  inbox: { ios: "tray", android: "inbox" },
  inboxes: { ios: "tray.2", android: "all_inbox" },
  // plan 419: the provider's labels outside the pills (Gmail's Social, Outlook's Other); People's two people are its own
  social: { ios: "bubble.left.and.bubble.right", android: "forum" },
  // plan 431: People in the Mail menu, and Search in the Mail bar
  people: { ios: "person.2", android: "group" },
  search: { ios: "magnifyingglass", android: "search" },
  otherMail: { ios: "tray.full", android: "move_to_inbox" },
  starred: { ios: "star", android: "star" },
  unstar: { ios: "star.slash", android: "star_border" },
  sent: { ios: "paperplane", android: "send" },
  drafts: { ios: "doc", android: "draft" },
  archive: { ios: "archivebox", android: "archive" },
  spam: { ios: "xmark.bin", android: "report" },
  trash: { ios: "trash", android: "delete" },
  folder: { ios: "folder", android: "folder" },
  read: { ios: "envelope.open", android: "drafts" },
  unread: { ios: "envelope.badge", android: "mark_email_unread" },
  restore: { ios: "tray.and.arrow.up", android: "restore_from_trash" },
  move: { ios: "folder", android: "drive_file_move" },
  reply: { ios: "arrowshape.turn.up.left", android: "reply" },
  more: { ios: "ellipsis.circle", android: "more_horiz" },
  // on a round button of its own, the bare dots (plan 400: the composer's More)
  ellipsis: { ios: "ellipsis", android: "more_horiz" },
  attachment: { ios: "paperclip", android: "attach_file" },
  compose: { ios: "square.and.pencil", android: "edit_square" },
  send: { ios: "arrow.up", android: "send" },
  close: { ios: "xmark", android: "close" },
  forward: { ios: "arrowshape.turn.up.right", android: "forward" },
  replyAll: { ios: "arrowshape.turn.up.left.2", android: "reply_all" },
  accounts: { ios: "envelope", android: "mail" },
  add: { ios: "plus.circle", android: "add_circle" },
  // plan 475 stage 5: the Calendar's New event, a bar button
  plus: { ios: "plus", android: "add" },
  general: { ios: "gearshape", android: "settings" },
  about: { ios: "info.circle", android: "info" },
  // plan 437: Settings → Sounds & Haptics
  sound: { ios: "speaker.wave.2", android: "volume_up" },
  // plan 454: Settings → Appearance
  appearance: { ios: "circle.lefthalf.filled", android: "contrast" },
  // plan 455: Settings → Swipes
  swipes: { ios: "hand.draw", android: "swipe" },
  setup: { ios: "hand.wave", android: "waving_hand" },
  write: { ios: "sparkles", android: "auto_awesome" },
  pen: { ios: "pencil.line", android: "edit" },
  undo: { ios: "arrow.uturn.backward", android: "undo" },
  tag: { ios: "tag", android: "label" },
  ai: { ios: "sparkles", android: "auto_awesome" },
  history: { ios: "clock.arrow.circlepath", android: "history" },
  warning: { ios: "exclamationmark.circle", android: "error" },
  storage: { ios: "internaldrive", android: "storage" },
  // plan 382: Settings' organising pages
  spaces: { ios: "square.stack", android: "layers" },
  categories: { ios: "tag", android: "label" },
  rules: { ios: "line.3.horizontal.decrease.circle", android: "filter_alt" },
  signature: { ios: "signature", android: "signature" },
  photo: { ios: "photo", android: "image" },
  mic: { ios: "mic", android: "mic" },
  snippet: { ios: "text.quote", android: "short_text" },
  offline: { ios: "wifi.slash", android: "wifi_off" },
  person: { ios: "person.crop.circle", android: "account_circle" },
} as const;

export type IconName = keyof typeof ICONS;

/** the SF Symbol's name, where iOS's own menus take one */
export const sfSymbol = (name: IconName) => ICONS[name].ios;

export function Icon({ name, size, color }: { name: IconName; size: number; color: string }) {
  return <SymbolView name={ICONS[name]} size={size} tintColor={color} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
