/**
 * The app's icons (plan 92): the name the UI imports → its Hugeicons free-core drawing. Edit here, then run
 * `pnpm --filter @terno/ui gen:icons` (a test fails on drift). Names are the lucide ones the UI started with;
 * mostly Hugeicons' own lucide aliases, and where those read poorly at 16 px the closest Hugeicons drawing.
 */
export const ICONS = {
  ALargeSmall: "TextFontIcon",
  // plan 194: reminders (a bell read as notifications, beside Pin)
  AlarmClock: "AlarmClockIcon",
  AlarmClockOff: "AlarmClockOffIcon",
  // terno.app (plan 97): the Mac download button
  Apple: "AppleIcon",
  Archive: "ArchiveIcon",
  ArrowDown: "ArrowDown02Icon",
  // plan 108: the focused sidebar's way back to all accounts
  ArrowLeft: "ArrowLeft02Icon",
  // plan 125: Pagination's Next
  ArrowRight: "ArrowRight02Icon",
  // plan 164: the AI strip's change field, its submit
  ArrowUp: "ArrowUp02Icon",
  AtSign: "AtIcon",
  BadgeCheck: "CheckmarkBadge01Icon",
  // plan 166: the digest row's "Not a newsletter"
  Ban: "UnavailableIcon",
  Baseline: "TextColorIcon",
  Bold: "TextBoldIcon",
  BookmarkPlus: "BookmarkAdd01Icon",
  Bot: "BotIcon",
  // the {variable} syntax itself: Hugeicons' Braces alias is parentheses
  Braces: "ThirdBracketIcon",
  Briefcase: "Briefcase01Icon",
  CalendarClock: "TimeScheduleIcon",
  CalendarDays: "Calendar03Icon",
  CaseSensitive: "TextFontIcon",
  Check: "Tick02Icon",
  CheckCheck: "TickDouble01Icon",
  ChevronDown: "ArrowDown01Icon",
  ChevronLeft: "ArrowLeft01Icon",
  ChevronRight: "ArrowRight01Icon",
  ChevronUp: "ArrowUp01Icon",
  CircleAlert: "AlertCircleIcon",
  CircleCheck: "CheckmarkCircle01Icon",
  Clock: "Clock01Icon",
  Cloud: "CloudIcon",
  // plan 272: a message's Show original
  Code: "SourceCodeIcon",
  PanelLeft: "SidebarLeftIcon",
  Columns2: "Layout2ColumnIcon",
  Command: "CommandIcon",
  Copy: "Copy01Icon",
  Database: "DatabaseIcon",
  Download: "Download01Icon",
  Ellipsis: "MoreHorizontalIcon",
  ExternalLink: "Share05Icon",
  // plan 240: "Always show in What matters"
  Eye: "ViewIcon",
  EyeOff: "ViewOffSlashIcon",
  FileDown: "FileDownloadIcon",
  Filter: "FilterIcon",
  // plan 108: "Focus on this account"
  Focus: "CenterFocusIcon",
  Folder: "Folder01Icon",
  FolderInput: "FolderInputIcon",
  // plan 107: New folder… / New subfolder…
  FolderPlus: "FolderAddIcon",
  Forward: "Redo01Icon",
  // terno.app (plan 97): the source link
  Github: "GithubIcon",
  Globe: "GlobeIcon",
  // plan 259: Add account's way in with Google, beside Microsoft's
  Google: "GoogleIcon",
  HardDrive: "HardDriveIcon",
  ImageOff: "ImageNotFound01Icon",
  ImagePlus: "ImageAdd01Icon",
  Inbox: "InboxIcon",
  IndentDecrease: "TextIndentLessIcon",
  IndentIncrease: "TextIndentMoreIcon",
  Info: "InformationCircleIcon",
  Italic: "TextItalicIcon",
  Keyboard: "KeyboardIcon",
  KeyRound: "Key02Icon",
  // terno.app: the language menu
  Languages: "TranslateIcon",
  Laptop: "LaptopIcon",
  LaptopMinimalCheck: "LaptopMinimalCheckIcon",
  Layers: "Layers01Icon",
  LifeBuoy: "LifebuoyIcon",
  ListChecks: "TaskDone01Icon",
  Link: "Link01Icon",
  Link2: "Link02Icon",
  List: "LeftToRightListBulletIcon",
  ListFilter: "ListFilterIcon",
  ListOrdered: "LeftToRightListNumberIcon",
  Loader2: "Loading03Icon",
  Lock: "SquareLock02Icon",
  Mail: "Mail01Icon",
  MailCheck: "MailValidation01Icon",
  MailMinus: "MailMinus01Icon",
  MailOpen: "MailOpen01Icon",
  Mails: "MailsIcon",
  // terno.app (plan 97): enlarge a screenshot
  Maximize: "ArrowExpandDiagonal01Icon",
  MessageSquareReply: "MessageSquareReplyIcon",
  MessageSquareText: "Message01Icon",
  // plan 259: Add account's way in with Microsoft (Outlook)
  Microsoft: "MicrosoftIcon",
  // plan 125: a checkbox's indeterminate dash
  Minus: "MinusSignIcon",
  Moon: "MoonIcon",
  // plan 333: the drag tip's gesture (a hand holding what it drags)
  MouseDrag: "CursorHold01Icon",
  // plan 114: the category tip's picture of a right-click (the right button shaded) and the pointer on the menu
  MousePointer: "Cursor01Icon",
  MouseRightClick: "MouseRightClick03Icon",
  // snippets: a note, apart from the blockquote's quote marks (TextQuote)
  NotepadText: "Note01Icon",
  OctagonAlert: "SpamIcon",
  OctagonX: "OctagonXIcon",
  Palette: "PaintBoardIcon",
  Paperclip: "Attachment01Icon",
  // plan 529: where an event is
  MapPin: "Location01Icon",
  Pencil: "PencilIcon",
  PenLine: "PencilEdit01Icon",
  // plan 115: pin a draft to the reading area's corner
  Pin: "PinIcon",
  PinOff: "PinOffIcon",
  // plan 179: a conversation pinned to the top of the Inbox (upright, the owner)
  PinTop: "Pin02Icon",
  Play: "PlayIcon",
  Plus: "Add01Icon",
  Printer: "PrinterIcon",
  Redo2: "Redo02Icon",
  RefreshCw: "RefreshIcon",
  RemoveFormatting: "TextClearIcon",
  // plan 158: a mail rule (if this, then that), never the quick filter's lines
  Route: "Route01Icon",
  Reply: "ReplyIcon",
  ReplyAll: "ReplyAllIcon",
  RotateCw: "RotateClockwiseIcon",
  Repeat: "RepeatIcon",
  Rows3: "Layout3RowIcon",
  Search: "Search01Icon",
  Send: "SentIcon",
  Settings2: "Settings02Icon",
  ShieldCheck: "SecurityCheckIcon",
  // plan 351: the composer's signature menu and Settings → Signatures
  Signature: "SignatureIcon",
  // plan 164: the AI strip's Shorter and Warmer, icon-only
  Shrink: "ArrowShrink02Icon",
  SlidersHorizontal: "SlidersHorizontalIcon",
  Smile: "SmileIcon",
  SquarePen: "PencilEdit02Icon",
  Star: "StarIcon",
  StarOff: "StarOffIcon",
  Strikethrough: "TextStrikethroughIcon",
  Newspaper: "News01Icon",
  Sun: "Sun01Icon",
  Sunrise: "SunriseIcon",
  Tag: "Tag01Icon",
  // plan 159: the sidebar's Sort into categories
  Tags: "TagsIcon",
  // plan 146: Settings → Dev mode
  Terminal: "ComputerTerminal01Icon",
  TextAlignCenter: "TextAlignCenterIcon",
  TextAlignEnd: "TextAlignRightIcon",
  TextAlignStart: "TextAlignLeftIcon",
  TextQuote: "QuoteUpIcon",
  // plan 433 (after UI rating round 2): quoted history, a bar beside lines, as a reply's quote is drawn (the quote
  // marks read as "66" at 13 px)
  TextQuoted: "LeftToRightBlockQuoteIcon",
  Trash2: "Delete02Icon",
  TriangleAlert: "Alert02Icon",
  Underline: "TextUnderlineIcon",
  Undo2: "Undo02Icon",
  Unlink: "Unlink01Icon",
  Upload: "Upload01Icon",
  UserRound: "UserCircleIcon",
  Users: "UserMultipleIcon",
  WifiOff: "WifiOff01Icon",
  // plan 367: terno.app's Windows download, beside the Mac's Apple
  Windows: "WindowsNewIcon",
  X: "Cancel01Icon",
  Zap: "FlashIcon",
} as const satisfies Record<string, `${string}Icon`>;

/**
 * Plan 447: Terno's own drawings, the name the UI imports → its module in `drawn/` (Hugeicons' node shape, so `icon()`
 * draws them as it draws the rest). Only what Hugeicons can't be: the AI mark, never the industry's sparkle.
 */
export const DRAWN = {
  // the AI mark, everywhere AI is (it replaced Sparkles)
  AiMark: "ai-mark",
  // plan 162: Summarize's own glyph, a page wearing the AI mark
  SummaryDoc: "summary-doc",
} as const satisfies Record<string, string>;

/** a second name for an icon above */
export const ALIASES = {
  LoaderCircle: "Loader2",
} as const satisfies Record<string, keyof typeof ICONS | keyof typeof DRAWN>;
