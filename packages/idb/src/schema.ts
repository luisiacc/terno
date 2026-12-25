import { BodyEpochChanged, indexedAnchors } from "@terno/store";
import { installBodyOwnership } from "./body-ownership";
import { installCaptureAccounting } from "./capture-repair";
import { categoryReferenceCeiling } from "./category-identities";
import { IDB_VERSION, OP_STORAGE_VERSION, OP_PART_STORES, decodeOpImage, inspectOpLayout, prepareOpWrites, type OpPartImage, type OpPartStore } from "./op-storage";
import { installAssetAccounting } from "./asset-accounting";
import { anchorKey, installSyncIndex, SYNC_ANCHOR_INDEX, SYNC_VALUES } from "./sync-records";
import { MemDb, type Committed, type ForeignKey, type Key, type Row, type Table, type TableSpec } from "./mem";
import { assertCertain, UNCERTAINTY_KEY, UncertainWriteError } from "./uncertainty";

/**
 * The IndexedDB schema: one object store per table of the SQL schema (same
 * columns, so the store commands read like their SQL counterparts), plus
 * `meta`. Logical migration ids follow the SQL ones; this adapter starts at
 * the v7 shape (bodies split, search outbox) as IndexedDB version 1; version 2
 * is SQL's v8 (the move journal keeps each removed row with its category);
 * version 3 is SQL's v9 (drafts v2); version 4 is SQL's v14 (plan 17: correspondents, thread facts); version 5 is SQL's v15 (Reply-To, defaulted on read).
 * Version 6 adds attachment assets (SQL v16); SQL v17 adds an in-memory partial index, with no persisted shape change.
 * Version 10 fences older adapters from mailboxes with incomplete-save markers.
 * Version 12 adds an account's own folders and their memberships (SQL v24, plan 68).
 * Version 14 fences adapters that cannot preserve reply subject context (SQL v26).
 * Version 21 adds reminders (SQL v34, plan 87).
 * Version 22 adds capture repair (SQL v36).
 * Version 23 adds scheduled sends (SQL v38, plan 94).
 * Logical 39 (plan 96) adds `messages.unsubscribe`: absent on older records reads as none, so no version change.
 * Version 24 adds forwards (SQL v44, plan 116); `categories.forward_json` and `filters.forward_json` read as none when absent.
 * Version 25 adds exact incoming body parts (SQL v45).
 * Version 26 adds shared body transaction authority (SQL v46).
 * Version 27 adds the AI new-mail marks and summaries (SQL v48, plans 131 and 132).
 * Version 28 adds writing profiles and generations (SQL v50, plan 133); SQL v49 is an index with no persisted shape here.
 * Version 29 adds Ask your mail's conversations and turns (SQL v51, plan 141).
 * Version 30 adds sent-mail marks and follow-ups (SQL v52, plan 142).
 * Version 33 adds pinned conversations (SQL v55, plan 179).
 * Version 34 adds received-mail marks and dated items (SQL v56, plan 204).
 * Version 35 adds what the dated reader read with nothing asked of the reader (SQL v60, plan 210).
 * SQL v64 (plan 210) adds `messages.sent_confirmed`: absent on older records reads as not confirmed, so no version change.
 * Version 36 adds the senders and kinds muted in What matters (SQL v69, plan 210, iteration 4).
 * SQL v67 (plan 210, iteration 4) adds `dated_items.before_day`, `confirms` and `wall` and `followups.before_day`: absent on
 * older records reads as none, so no version change.
 * SQL v71 (plan 210, iteration 5) adds `dated_items.part_of_day` and `followups.part_of_day`: absent on older records reads as
 * the whole day, so no version change.
 * Version 37 adds a kind muted from one sender in What matters (SQL v72, plan 210, iteration 5).
 * SQL v73 (plan 210, iteration 5) adds `ai_dated_mail.looked_at`: absent on older marks reads as unclaimed, so no version change.
 * Version 38 adds Done and Later on a conversation waiting on you (SQL v74, plan 215).
 * SQL v75 (plan 216) lets a waiting record be `removed`: no CHECK here, and its index is in memory, so no version change.
 * Version 39 adds the senders always shown in What matters (SQL v76, plan 240).
 * Version 40 adds What matters in the user's words: verdicts, wanted items and their marks (SQL v77, plan 249).
 * SQL v78 (plan 256) adds `threads.only_yours`: absent reads 0, so no version change; a mailbox from before asks the tabs
 * backfill to write it (store.ts).
 * SQL v79 (plan 261) adds `messages.code` and `threads.code`: absent reads as none, so no version change; mail from before
 * has none stored (a code shows for two hours).
 * SQL v80 (plan 267) drops the capture repairs' reason CHECK and adds `detail`: IndexedDB has no CHECKs, and an absent
 * `detail` reads as none, so no version change.
 * SQL v81 (plan 259) drops the account kind and owner provider CHECKs: none here, so no version change.
 * Version 41 adds an Outlook message's folder (SQL v82, plan 259).
 * Version 42 adds your word on who is a person (SQL v83, plan 278).
 * Version 43 adds Put away's placements and the senders kept out of a category's automatic filing (SQL v84, plan 282).
 * Version 44 adds the follow-ups reader's marks of received mail (SQL v85, plan 280); SQL v85's rebuild of `followups` drops
 * the kind's CHECK (none here) and adds `firm`, `due_day`, `person_key`, `arrived_hint`, `moved_at` and `moved_by`: absent on older records reads as
 * a firm promise with none of the rest, and `owed` is an in-memory index.
 * SQL v86 (plan 319) adds `categories.ai_note`: an absent one reads as none, so no version change.
 * SQL v87 (plan 339) adds `ai_prepared_replies.answers_json`: an absent one reads as none, so no version change.
 * SQL v88 (plan 351) adds `drafts.signature_json`: an absent one reads as none, so no version change.
 * Version 45 adds the records sync's mirror, push queue and state (SQL v89, plan 320); SQL's `sync_anchor` and its triggers
 * are an in-memory index here (sync-records.ts).
 * Version 46 moves the mirror's values and anchors to a lazy store, `sync_values`, whose IndexedDB index of anchors is SQL's
 * `sync_anchor` (plan 320's substrate review, G9; no SQL change).
 * SQL v90 (plan 321) adds `forward_eligible.received_at`: an absent one reads as none, so no version change.
 * Version 47 adds `filter_live` (SQL v91, plan 321); v91's `categories.sync_id` and `filters.sync_id` read as none when
 * absent, and their unique indexes are in-memory ones here (`sync`).
 * SQL v92 (plan 320 §6) adds `dated_items.born_text` and `born_day` and `followups.born_day`: absent on older records reads as
 * none (the words and day now stand for them), so no version change.
 * SQL v93 (plan 369) adds `ai_turns.reach`: an absent one reads as the best few, so no version change.
 * SQL v94 (plan 391) adds `threads.sent_date`, Sent's order: an absent one reads as the thread's last date (the order from
 * before), so no version change; a mailbox from before (logical schema below 94) asks folders.rebuild's slices to fill it
 * (store.ts), and SQL's `threads_sent_on` is an in-memory order here (`Ctx.sentOrder`).
 * Version 48 adds other devices' shared sends and this device's claims (SQL v95, plan 371); v95's `scheduled_sends.sync_id`,
 * `sync_rev` and `message_id` read as none when absent (a send from here alone).
 * Version 49 adds the cancels kept for the server (SQL v96, plan 371's Astra review); v96's `scheduled_sends.sync_acct`,
 * `minted_at`, `pub_rev` and `cancel_at` read as none when absent, and `shared_sends.acct` and `send_reports.acct` as "".
 * SQL v97 (plan 419) adds `threads.newsletter` and `newsletter_from`: absent ones read as not yet worked out (in Inbox) and
 * the facts backfill fills them, so no version change; SQL's `threads_news_*` indexes are in-memory orders here.
 * SQL v99 (plan 433) adds `drafts.checks_json`: an absent one reads as none, so no version change.
 * SQL v98 (plan 420) adds indexes only, in-memory orders here.
 * SQL v100 (plan 435) adds `scheduled_sends.unless_after`: an absent one reads as none (unconditional), so no version change.
 * Version 50 adds what an account has read of each invitation (SQL v101, plan 464).
 * Version 51 adds the addresses that reach an account, their evidence, repairs and rereads (SQL v103, plan 484); a mailbox
 * from before (logical schema below 103) holding mail reads it in the routes' backfill slices (store.ts, routes.ts).
 * Version 52 adds local senders (plan 490). Version 53 keeps older writers from dropping shared SMTP connection IDs (plan 491).
 * SQL v108 (plan 545) adds `drafts.forward_excluded_json`: an absent one reads as null (legacy/unknown), so no version change.
 */
export { IDB_VERSION };
/** the SQL schema this one mirrors (migration ids are shared across adapters) */
export const LOGICAL_SCHEMA = 109;
/** the last logical schema that changed what the instant search index holds (its snapshots carry it) */
export const SEARCH_SCHEMA = 7;

const fk = (column: string) => ({ [`fk_${column}`]: [column] as const });

/**
 * `early`: loaded before the store opens (what the first screen and the
 * backend's startup read: lists, counts, accounts, settings, ops, the
 * training set); the rest (messages and their satellites) loads right after,
 * and every command and read that needs it waits for it.
 */
export const TABLES: readonly (TableSpec & { memoryOnly?: boolean; early?: boolean })[] = [
  { name: "body_protocol", early: true, key: ["id"] },
  { name: "body_heads", key: ["message_id"], indexes: { capture: ["capture_id"], ...fk("message_id") } },
  { name: "body_captures", key: ["id"], indexes: fk("account_id") },
  { name: "body_parts", key: ["capture_id", "field", "ordinal"], lazy: true },
  { name: "capture_repairs", key: ["account_id", "key"], indexes: { ...fk("account_id"), ...fk("message_id"), discovery: ["account_id", "key"], state: ["account_id", "state", "key"] } },
  { name: "flag_clocks", early: true, key: ["account_id"], indexes: fk("account_id") },
  { name: "message_flag_intents", key: ["message_id", "field"], indexes: { ...fk("account_id"), ...fk("message_id"), snapshot: ["snapshot_account_id"] } },
  { name: "flag_op_effects", key: ["op_id", "message_id", "field"], indexes: { ...fk("account_id"), ...fk("op_id"), ...fk("message_id"), parked_version: { columns: ["message_id", "field", "intent_version", "value"], where: (r) => r.active === 0 && r.intent_version != null && r.intent_version !== 0 }, parked_zero: { columns: ["message_id", "field", "value"], where: (r) => r.active === 0 && (r.intent_version == null || r.intent_version === 0) } } },
  { name: "accounts", early: true, key: ["id"] },
  // plan 86: a Gmail tab's threads, and its unread ones (a tab page and its count never walk the mailbox)
  { name: "threads", early: true, key: ["id"], autoId: true, indexes: { ...fk("account_id"), provider: ["account_id", "provider_thread_id"], tab: { columns: ["account_id", "tab"], where: (r) => r.in_inbox === 1 && (r.tab as number) > 0 }, tab_unread: { columns: ["account_id", "tab"], where: (r) => r.in_inbox === 1 && (r.tab as number) > 0 && (r.unread_count as number) > 0 } } },
  {
    name: "messages",
    key: ["id"],
    // plan 546 (SQL v109): messages may carry optional `from_email_norm` when folded sender differs from canonical `from_email` (absent/null reuses `from_email`)
    indexes: { ...fk("thread_id"), ...fk("account_id"), sent: { columns: ["account_id"], where: (r) => r.is_sent === 1 && r.is_draft !== 1 }, provider: ["account_id", "provider_msg_id"], rfc: ["account_id", "rfc_message_id"], from: ["from_email"], domain: ["from_domain"], list: ["list_id"], body_state: ["body_state"], attachment_pending: ["account_id", "attachment_pending"], twins: { columns: ["account_id", "from_email", "date", "size", "subject"], where: (r) => !r.rfc_message_id }, pending_bodies: { columns: ["account_id"], where: (r) => r.attachment_pending === 1 || (r.body_state !== "full" && r.attachments_captured !== 2) } },
  },
  { name: "message_bodies", key: ["message_id"], lazy: true },
  { name: "message_refs", key: ["account_id", "ref", "message_id"], indexes: { ...fk("message_id"), ref: ["account_id", "ref"] } },
  { name: "imap_identity_holds", key: ["message_id"], indexes: { ...fk("message_id"), ...fk("account_id") } },
  { name: "message_locations", key: ["message_id", "mailbox"], indexes: { ...fk("message_id"), uid: ["account_id", "mailbox", "uidvalidity", "uid"], mailbox: ["account_id", "mailbox"] } },
  // plan 259: an Outlook message's one user folder (Graph's id; a role folder has none), by message and by folder
  { name: "message_folders", key: ["message_id"], indexes: { ...fk("message_id"), account_folder: ["account_id", "folder"] } },
  { name: "attachment_assets", key: ["id"], indexes: fk("account_id") },
  { name: "attachment_chunks", key: ["id"], indexes: fk("asset_id") },
  { name: "attachment_bytes", key: ["chunk_id"], lazy: true },
  { name: "attachment_links", key: ["id"], indexes: { ...fk("asset_id"), ...fk("draft_id"), ...fk("message_id"), ...fk("op_id") } },
  { name: "attachments", key: ["id"], autoId: true, indexes: fk("message_id") },
  { name: "category_counter", early: true, key: ["id"] },
  // plan 321: `sync`, a category by its name on every device (SQL's unique index; absent until filled)
  { name: "categories", early: true, key: ["id"], autoId: true, indexes: { sync: { columns: ["sync_id"], where: (r) => typeof r.sync_id === "string" } } },
  // plan 68: an account's own folders, and which threads are in them (the sidebar and counts read both at startup)
  // (`aliased`: the few a pending IMAP rename here still caches mail for elsewhere, plan 107 round 16 #1; in memory only)
  { name: "folders", early: true, key: ["account_id", "key"], indexes: { ...fk("account_id"), aliased: { columns: ["account_id"], where: (r) => Array.isArray(r.aliases) && r.aliases.length > 0 } } },
  { name: "folder_rebuilds", key: ["account_id", "key"], indexes: fk("account_id") },
  { name: "thread_folders", early: true, key: ["thread_id", "folder"], indexes: { ...fk("thread_id"), folder: ["account_id", "folder"], unread: { columns: ["account_id", "folder"], where: (r) => r.unread === 1 } } },
  { name: "thread_categories", early: true, key: ["thread_id", "category_id"], indexes: { ...fk("thread_id"), ...fk("category_id"), batch: ["batch_id"] } },
  // plan 87: a thread's reminder (a handful; the renderer reads them at startup)
  { name: "reminders", early: true, key: ["thread_id"] },
  // plan 179: a conversation pinned to the Inbox's top (a handful; the renderer reads them at startup)
  { name: "pins", early: true, key: ["thread_id"] },
  { name: "filters", early: true, key: ["id"], autoId: true, indexes: { sync: { columns: ["sync_id"], where: (r) => typeof r.sync_id === "string" } } },
  // plan 321 §5: live mail a body filter may still act on, on a syncing device
  { name: "filter_live", key: ["message_id"], indexes: fk("message_id") },
  { name: "filter_applications", key: ["filter_id", "message_id"], indexes: { ...fk("filter_id"), ...fk("message_id") } },
  // plan 127: `folder_moves`, the unsettled folder moves membership reads (one lookup, however many other ops wait; in memory only)
  { name: "ops", early: true, key: ["id"], indexes: { ...fk("account_id"), state: ["state"], folder_moves: { columns: ["account_id"], where: (r) => (r.kind === "moveToFolder" || r.kind === "leaveFolder") && (r.state === "queued" || r.state === "running") } }, track: ["seq"] },
  { name: "op_targets", early: true, key: ["op_id", "message_id"], indexes: { ...fk("op_id"), message: ["message_id"] } },
  { name: "user_actions", key: ["id"], autoId: true },
  { name: "dismissed_suggestions", early: true, key: ["key"] },
  { name: "draft_counter", early: true, key: ["id"] },
  { name: "drafts", early: true, key: ["id"], autoId: true, indexes: { ...fk("account_id"), ...fk("thread_id") } },
  // plan 94: a draft's scheduled send (a handful; the backend reads them at startup)
  { name: "scheduled_sends", early: true, key: ["draft_id"] },
  // plan 371: another device's shared send held here, and each claim this device asked for (`op`: the send it queued)
  { name: "shared_sends", early: true, key: ["send_id"], indexes: fk("account_id") },
  { name: "send_reports", early: true, key: ["send_id"], indexes: { op: ["op_id"] } },
  // plan 371 (Astra's review 6): a cancel a draft's edit or deletion asked of the server, until it answers
  { name: "send_cancels", early: true, key: ["send_id"] },
  // plan 116: new mail that may be forwarded, the forwards (the backend reads them at startup) and who got what
  // ordered (plan 321's final review, A15): a take-over's backlog pages by message id and a move reads the newest mark
  { name: "forward_eligible", key: ["message_id"], indexes: fk("message_id"), ordered: true },
  { name: "forwards", early: true, key: ["id"], autoId: true, indexes: { ...fk("message_id"), ...fk("account_id"), state: ["state"], rule: ["rule_kind", "rule_id"], message_rule: ["message_id", "rule_kind", "rule_id"] } },
  { name: "forward_recipients", key: ["message_id", "address"], indexes: { ...fk("message_id"), ...fk("forward_id") } },
  // plan 131 revision 5: new mail the AI features want; plan 132: a thread's summary and the queue
  { name: "ai_new_mail", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"], wants_summary: ["wants_summary"], wants_category: ["wants_category"] } },
  { name: "ai_summaries", key: ["thread_id"], indexes: { ...fk("thread_id"), state: ["state"] } },
  // plan 133: `identity` is the logical key: a memory index omits nulls and isn't unique, so `scope_key` is never null
  { name: "writing_profiles", key: ["id"], autoId: true, indexes: { ...fk("account_id"), identity: ["scope_key", "language"], scope: ["scope"] } },
  { name: "writing_generations", key: ["id"], autoId: true, indexes: { ...fk("account_id"), ...fk("draft_id"), ...fk("message_id"), texts: { columns: ["has_text"], where: (r) => r.generated !== "" }, markers: { columns: ["has_text"], where: (r) => r.generated === "" } } },
  // plan 141: the last 100 questions
  { name: "ai_conversations", key: ["id"], autoId: true },
  { name: "ai_turns", key: ["id"], autoId: true, indexes: fk("conversation_id") },
  // plan 142: `identity` is the logical unique key, as a memory index isn't one
  { name: "ai_sent_mail", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"] } },
  { name: "ai_digests", early: true, key: ["day"], indexes: {} },
  { name: "ai_prepared_replies", early: true, key: ["thread_id"], indexes: {} },
  // plan 210 (iteration 2): `same` holds a duplicate's canonical; iteration 3, `answers` a promise's request (in memory, a
  // null left out: no version bump)
  // plan 280: `owed` holds a debtor's open promises to you (SQL's partial `followups_owed`)
  { name: "followups", early: true, key: ["id"], autoId: true, indexes: { ...fk("thread_id"), identity: ["message_id", "item"], state: ["state"], top: ["inbox_state"], same: ["same_as"], answers: ["answers"], owed: { columns: ["person_key"], where: (r) => r.kind === "theirs" && (r.state === "open" || r.state === "due") } } },
  // plan 280: received mail the follow-ups reader may read for promises owed to you
  { name: "ai_owed_mail", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"], sender: ["sender_key"] } },
  // plan 204: as plan 142's; `open` and `sender` hold only open rows (SQL's partial indexes)
  { name: "ai_dated_mail", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"] } },
  { name: "dated_items", early: true, key: ["id"], autoId: true, indexes: { ...fk("thread_id"), identity: ["message_id", "item"], message: ["message_id"], state: ["state"], sender: { columns: ["sender_key"], where: (r) => r.state === "open" }, same: ["same_as"] } },
  // plan 210 (iteration 2): read by the dated reader with nothing asked of the reader, by thread for Needs you
  { name: "dated_nothing_asked", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"] } },
  // plan 210 (iteration 4): senders and kinds muted in What matters, by what they are (Needs you reads the senders)
  { name: "dated_mutes", early: true, key: ["target", "key"], indexes: { target: ["target"] } },
  // plan 210 (iteration 5): a kind muted from one sender, by sender (the reader's finish reads one sender's)
  { name: "dated_mute_pairs", early: true, key: ["sender_key", "kind"], indexes: { sender: ["sender_key"] } },
  // plan 240: the senders always shown in What matters (the facts and Needs you's walk read it, so it loads early)
  { name: "shown_senders", early: true, key: ["key"], indexes: {} },
  // plan 278: your word on who is a person (the facts read it, so it loads early)
  { name: "person_rules", early: true, key: ["key"], indexes: {} },
  // plan 464: what an account has read of each invitation's event, and the answer sent (a few rows per invitation opened)
  { name: "invitation_events", key: ["account_id", "uid", "recurrence_id"], indexes: fk("account_id") },
  // plan 484: an address that reaches an account (a forward, an alias), the evidence it's learned from (at most
  // `ROUTE_EVIDENCE_MAX` rows, `address`: one address's domains), a learned route's repair, and a repair's marks
  { name: "route_evidence", key: ["account_id", "address", "domain"], indexes: { ...fk("account_id"), address: ["account_id", "address"] } },
  { name: "routes", key: ["account_id", "address"], indexes: fk("account_id") },
  { name: "route_repairs", key: ["account_id", "address"], indexes: fk("account_id") },
  { name: "route_rereads", key: ["message_id"] },
  // plan 475: the calendar, empty until Calendar is turned on (then a calendar's events and their instances; a short
  // instance by its start's UTC day, `day`, a long one apart: the memory indexes are equality maps)
  // (on demand: loaded the first time the calendar is used, never while Calendar is off)
  { name: "cal_calendars", key: ["id"], autoId: true, onDemand: true, indexes: fk("account_id") },
  { name: "cal_events", key: ["id"], autoId: true, onDemand: true, indexes: { ...fk("calendar_id"), ...fk("source_message_id"), key: ["calendar_id", "uid", "recurrence_id"], uid: ["calendar_id", "uid"], remote: { columns: ["calendar_id", "remote_id"], where: (r) => r.remote_id != null }, series: { columns: [], where: (r) => r.rrule != null } } },
  { name: "cal_instances", key: ["event_id", "occurrence_key"], onDemand: true, indexes: { ...fk("event_id"), day: { columns: ["day"], where: (r) => r.long === 0 }, long: { columns: ["long"], where: (r) => r.long === 1 } } },
  // plan 282: one row per put-away conversation (a week's worth); the kept senders by category
  { name: "placements", early: true, key: ["thread_id"], indexes: { ...fk("thread_id") } },
  { name: "cls_kept_senders", early: true, key: ["category_id", "sender"], indexes: { ...fk("category_id") } },
  // plan 249: the words' verdicts and what a show rule brought load early (the first screen places by them); the marks hang off
  // messages. `open` holds only open items (SQL's partial index); a memory index has no order, so the pages sort
  { name: "preference_verdicts", early: true, key: ["target"], indexes: {} },
  { name: "wanted_items", early: true, key: ["id"], autoId: true, indexes: { ...fk("thread_id"), open: { columns: ["state"], where: (r) => r.state === "open" }, message: ["message_id"] } },
  { name: "wanted_marks", key: ["message_id"], indexes: { ...fk("message_id"), thread: ["thread_id"], source: ["source"] } },
  // plan 215: Done and Later on a conversation waiting on you, a record per message (`done`, Earlier's; `later`, the deferrals;
  // plan 216, `removed`, off What matters: the count's)
  { name: "waiting_acts", key: ["message_id"], indexes: { ...fk("message_id"), done: { columns: ["state"], where: (r) => r.state === "done" }, later: { columns: ["state"], where: (r) => r.state === "later" }, removed: { columns: ["state"], where: (r) => r.state === "removed" } } },
  // plan 320: the records sync's mirror (`kind`: a kind's records, paged in key order by sync-records.ts), its push queue
  // (`identity`: one row per record) and state, per Terno account. The mirror's values and anchors are lazy (G9: up to
  // 200,000 thread records); `sync_values` has an IndexedDB index of anchors (`anchors`, made by the upgrade)
  { name: "sync_local", key: ["acct", "kind", "stable_key"], indexes: { ...fk("thread_id"), acct: ["acct"], kind: ["acct", "kind"] } },
  { name: "sync_values", key: ["acct", "kind", "stable_key"], lazy: true },
  { name: "sync_outbox", key: ["id"], autoId: true, indexes: { acct: ["acct"], identity: ["acct", "kind", "stable_key"] } },
  { name: "sync_state", key: ["acct", "k"], indexes: { acct: ["acct"] } },
  { name: "send_copies", early: true, key: ["opId"], indexes: fk("accountId") },
  { name: "send_copy_bytes", key: ["id"], lazy: true },
  { name: "recipient_receipts", early: true, key: ["opId"], indexes: fk("accountId") },
  { name: "recipient_receipt_parts", key: ["id"], lazy: true },
  { name: "settings", early: true, key: ["key"] },
  // plan 17: the addresses you send from (own) and have written to (written)
  { name: "correspondents", early: true, key: ["email"], indexes: { own: ["own"] } },
  { name: "secrets", early: true, key: ["name"] },
  { name: "owner", early: true, key: ["id"], indexes: fk("account_id") },
  { name: "owner_history", key: ["id"], autoId: true },
  { name: "cls_examples", early: true, key: ["thread_id", "category_id"], indexes: { ...fk("thread_id"), ...fk("category_id"), sender: ["category_id", "sender"], batch: ["batch_id"], source: ["source"] } },
  // pending: plan 325's re-check walks a category's waiting suggestions (in memory, so no version change)
  { name: "cls_decisions", early: true, key: ["thread_id", "category_id"], indexes: { ...fk("thread_id"), ...fk("category_id"), outcome: ["kind", "outcome"], kind: ["kind"], pending: { columns: ["category_id"], where: (r) => r.kind === "suggest" && r.outcome == null } } },
  { name: "cat_batches", early: true, key: ["id"], autoId: true, indexes: fk("category_id") },
  { name: "cls_snapshot", early: true, key: ["id"] },
  { name: "cat_move_threads", key: ["batch_id", "thread_id"], indexes: fk("batch_id") },
  { name: "cat_move_rows", key: ["batch_id", "thread_id", "category_id"], indexes: fk("batch_id") },
  { name: "cat_move_examples", key: ["batch_id", "thread_id", "category_id"], indexes: fk("batch_id") },
  { name: "cat_move_decisions", key: ["batch_id", "thread_id", "category_id"], indexes: fk("batch_id") },
  { name: "search_outbox", early: true, key: ["seq"] },
  { name: "search_state", early: true, key: ["id"] },
  // a rebuild's hold on the log: no build survives a restart (SQL clears them on open)
  { name: "search_leases", key: ["id"], autoId: true, memoryOnly: true },
];

const c = (table: string, column: string, parent: string): ForeignKey => ({ table, column, parent, onDelete: "cascade" });

export const FOREIGN_KEYS: readonly ForeignKey[] = [
  c("body_heads", "message_id", "messages"),
  c("capture_repairs", "account_id", "accounts"),
  c("capture_repairs", "message_id", "messages"),
  c("flag_clocks", "account_id", "accounts"),
  c("message_flag_intents", "account_id", "accounts"),
  c("message_flag_intents", "message_id", "messages"),
  c("flag_op_effects", "account_id", "accounts"),
  c("flag_op_effects", "message_id", "messages"),
  c("flag_op_effects", "op_id", "ops"),
  c("threads", "account_id", "accounts"),
  c("messages", "account_id", "accounts"),
  c("messages", "thread_id", "threads"),
  c("message_bodies", "message_id", "messages"),
  c("message_refs", "message_id", "messages"),
  c("imap_identity_holds", "message_id", "messages"),
  c("imap_identity_holds", "account_id", "accounts"),
  c("message_locations", "message_id", "messages"),
  c("message_folders", "message_id", "messages"),
  c("placements", "thread_id", "threads"),
  c("cls_kept_senders", "category_id", "categories"),
  c("attachment_assets", "account_id", "accounts"),
  c("attachment_chunks", "asset_id", "attachment_assets"),
  c("attachment_bytes", "chunk_id", "attachment_chunks"),
  c("attachment_links", "asset_id", "attachment_assets"),
  c("attachment_links", "draft_id", "drafts"),
  c("attachment_links", "message_id", "messages"),
  c("attachment_links", "op_id", "ops"),
  c("attachments", "message_id", "messages"),
  c("folders", "account_id", "accounts"),
  c("folder_rebuilds", "account_id", "accounts"),
  c("thread_folders", "thread_id", "threads"),
  c("thread_categories", "thread_id", "threads"),
  c("reminders", "thread_id", "threads"),
  c("pins", "thread_id", "threads"),
  c("invitation_events", "account_id", "accounts"),
  // a removed account leaves its Terno calendar, unbound, with its events (plan 475, Astra review #1)
  c("route_evidence", "account_id", "accounts"),
  c("routes", "account_id", "accounts"),
  c("route_repairs", "account_id", "accounts"),
  c("route_rereads", "message_id", "messages"),
  { table: "cal_calendars", column: "account_id", parent: "accounts", onDelete: "setNull" },
  c("cal_events", "calendar_id", "cal_calendars"),
  c("cal_instances", "event_id", "cal_events"),
  // (cal_events.source_message_id has no constraint here: the calendar's tables load on demand, so a message deleted
  // while they're on disk couldn't clear it, and the next write would fail its parent check (Astra round 2 #2). A link
  // to a message that's gone reads as none: the calendar service asks for the message each time it shows the link.)
  c("thread_categories", "category_id", "categories"),
  c("filter_applications", "filter_id", "filters"),
  c("filter_applications", "message_id", "messages"),
  c("ops", "account_id", "accounts"),
  c("send_copies", "opId", "ops"),
  c("send_copies", "accountId", "accounts"),
  c("recipient_receipts", "opId", "ops"),
  c("recipient_receipts", "accountId", "accounts"),
  c("op_targets", "op_id", "ops"),
  c("drafts", "account_id", "accounts"),
  c("scheduled_sends", "draft_id", "drafts"),
  c("shared_sends", "account_id", "accounts"),
  c("forward_eligible", "message_id", "messages"),
  c("filter_live", "message_id", "messages"),
  c("forwards", "message_id", "messages"),
  c("forwards", "account_id", "accounts"),
  c("forward_recipients", "message_id", "messages"),
  c("forward_recipients", "forward_id", "forwards"),
  c("ai_new_mail", "message_id", "messages"),
  c("ai_summaries", "thread_id", "threads"),
  c("ai_turns", "conversation_id", "ai_conversations"),
  c("ai_sent_mail", "message_id", "messages"),
  c("ai_prepared_replies", "thread_id", "threads"),
  c("followups", "thread_id", "threads"),
  c("ai_owed_mail", "message_id", "messages"),
  c("ai_dated_mail", "message_id", "messages"),
  c("dated_items", "thread_id", "threads"),
  c("dated_nothing_asked", "message_id", "messages"),
  c("waiting_acts", "message_id", "messages"),
  c("wanted_items", "thread_id", "threads"),
  c("wanted_marks", "message_id", "messages"),
  c("writing_profiles", "account_id", "accounts"),
  c("writing_generations", "account_id", "accounts"),
  c("writing_generations", "draft_id", "drafts"),
  c("writing_generations", "message_id", "messages"),
  { table: "drafts", column: "thread_id", parent: "threads", onDelete: "setNull" },
  // plan 320: a record whose thread goes waits for its mail again
  { table: "sync_local", column: "thread_id", parent: "threads", onDelete: "setNull" },
  { table: "owner", column: "account_id", parent: "accounts", onDelete: "setNull" },
  c("cls_examples", "thread_id", "threads"),
  c("cls_examples", "category_id", "categories"),
  c("cls_decisions", "thread_id", "threads"),
  c("cls_decisions", "category_id", "categories"),
  c("cat_batches", "category_id", "categories"),
  c("cat_move_threads", "batch_id", "cat_batches"),
  c("cat_move_rows", "batch_id", "cat_batches"),
  c("cat_move_examples", "batch_id", "cat_batches"),
  c("cat_move_decisions", "batch_id", "cat_batches"),
];

const PERSISTED = TABLES.filter((t) => !t.memoryOnly);

export function createMemDb(): MemDb {
  const db = new MemDb(TABLES, FOREIGN_KEYS);
  installAssetAccounting(db);
  installBodyOwnership(db);
  installCaptureAccounting(db);
  installSyncIndex(db);
  return db;
}

export function request<T>(r: IDBRequest<T>): Promise<T> {
  const pending = new Promise<T>((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  void pending.catch(() => {});
  return pending;
}

/** A write that completed after an error may have persisted only part of a command. */
export class PartialCommit extends Error {
  constructor(readonly original: unknown) { super("IndexedDB completed after a write error"); }
}

const WRITE_MARKER = Object.freeze({ version: 1 });
type TrackRequest = <T>(request: IDBRequest<T>, success?: (result: T) => void) => void;
type TrackCursor = (request: IDBRequest<IDBCursorWithValue | null>, visit: (cursor: IDBCursorWithValue) => void) => void;

export async function writeTransaction(tx: IDBTransaction, enqueue: (track: TrackRequest, scan: TrackCursor) => void, inspected?: () => void): Promise<void> {
  let firstError: unknown, failed = false;
  let enqueued = 0, succeeded = 0, enqueueDone = false, cleared = false, clearQueued = false;
  const record = (error: unknown) => {
    if (!failed) { failed = true; firstError = error; }
  };
  const abort = (error: unknown) => {
    record(error);
    try { tx.abort(); } catch { /* Wait for the actual terminal event. */ }
  };
  const guarded = (fn: () => void) => () => {
    try { fn(); } catch (error) { abort(error); }
  };
  const observeError = (event: Event) => record((event.target as IDBRequest | null)?.error ?? tx.error ?? new Error("IndexedDB transaction failed"));
  const terminal = new Promise<"complete" | "abort">((resolve) => {
    tx.addEventListener("error", observeError, true);
    tx.addEventListener("complete", () => resolve("complete"));
    tx.addEventListener("abort", () => resolve("abort"));
  });
  const clear = () => {
    if (failed || !enqueueDone || succeeded !== enqueued || clearQueued) return;
    clearQueued = true;
    const request = tx.objectStore("meta").delete(UNCERTAINTY_KEY);
    request.addEventListener("error", observeError);
    request.addEventListener("success", guarded(() => { cleared = true; }));
  };
  const bodySucceeded = guarded(() => { succeeded++; clear(); });
  const track: TrackRequest = (request, success) => {
    enqueued++;
    request.addEventListener("error", observeError);
    request.addEventListener("success", success ? guarded(() => { success(request.result); bodySucceeded(); }) : bodySucceeded);
  };
  const scan: TrackCursor = (request, visit) => {
    enqueued++;
    request.addEventListener("error", observeError);
    request.addEventListener("success", guarded(() => {
      const cursor = request.result;
      if (cursor) { visit(cursor); cursor.continue(); }
      else bodySucceeded();
    }));
  };
  try {
    const meta = tx.objectStore("meta");
    const guard = meta.getKey(UNCERTAINTY_KEY);
    guard.addEventListener("error", observeError);
    guard.addEventListener("success", guarded(() => {
      inspected?.();
      if (guard.result !== undefined) { abort(new UncertainWriteError()); return; }
      const marker = meta.put(WRITE_MARKER, UNCERTAINTY_KEY);
      marker.addEventListener("error", observeError);
      marker.addEventListener("success", guarded(() => {
        if (failed) return;
        enqueue(track, scan);
        enqueueDone = true;
        clear();
      }));
    }));
  } catch (error) {
    abort(error);
  }
  const outcome = await terminal;
  if (firstError instanceof UncertainWriteError) throw firstError;
  if (outcome === "complete") {
    if (failed) throw new PartialCommit(firstError);
    if (!enqueueDone || succeeded !== enqueued || !cleared) throw new PartialCommit(new Error("IndexedDB write did not confirm every request"));
    return;
  }
  if (failed) throw firstError;
  throw tx.error ?? new Error("IndexedDB transaction aborted");
}

export const databaseName = (name: string) => `terno-${name}`;

/**
 * Opens (creating) the mailbox's database. A database written by a newer
 * version of this adapter is refused with the same message as SQL's
 * migrations, so hosts treat both alike (reload to update, change nothing).
 */
export async function openIdb(factory: IDBFactory, name: string): Promise<IDBDatabase> {
  const open = factory.open(databaseName(name), IDB_VERSION);
  let admissionFailure: unknown, admissionFailed = false, upgradeInspected = true;
  let upgradeWrite: Promise<{ ok: true } | { ok: false; error: unknown }> | undefined;
  open.onupgradeneeded = (event) => {
    const db = open.result, tx = open.transaction!;
    upgradeInspected = false;
    const refuse = (error: unknown) => {
      if (!admissionFailed) { admissionFailed = true; admissionFailure = error; }
      try { tx.abort(); } catch { /* The open result still must be refused. */ }
    };
    const upgrade = (track: TrackRequest, scan: TrackCursor) => {
      if (event.oldVersion < 26) {
        if (event.oldVersion !== 0) db.createObjectStore("body_protocol");
        track(tx.objectStore("body_protocol").put({ id: 1, epoch: "0" }, 1));
      }
      if (event.oldVersion < 25) {
        if (event.oldVersion !== 0) for (const name of ["body_captures", "body_parts", "body_heads"]) db.createObjectStore(name);
        tx.objectStore("body_heads").createIndex("capture", "capture_id", { unique: true });
        track(tx.objectStore("meta").put({ pending: event.oldVersion !== 0, after: 0 }, "bodyPartsUpgrade"));
      }
      if (event.oldVersion < 22) {
        const repairs = event.oldVersion === 0 ? tx.objectStore("capture_repairs") : db.createObjectStore("capture_repairs");
        repairs.createIndex("discovery", ["account_id", "key"]);
        repairs.createIndex("state", ["account_id", "state", "key"]);
      }
      if (event.oldVersion < 19) tx.objectStore("messages").createIndex("cached_provider", ["account_id", "provider_msg_id"]);
      if (event.oldVersion < OP_STORAGE_VERSION) for (const name of OP_PART_STORES) db.createObjectStore(name);
      if (event.oldVersion >= 1) {
        if (event.oldVersion < 8) for (const name of ["flag_clocks", "message_flag_intents", "flag_op_effects"]) db.createObjectStore(name);
        if (event.oldVersion < 7) db.createObjectStore("draft_counter");
        if (event.oldVersion < 2) upgradeMoveRows(tx, track);
        if (event.oldVersion < 3) upgradeDrafts(tx, track);
        if (event.oldVersion < 4) upgradeFacts(db, tx, track);
        if (event.oldVersion < 6) {
          for (const name of ["attachment_assets", "attachment_chunks", "attachment_bytes", "attachment_links"]) db.createObjectStore(name);
          const messages = open.transaction!.objectStore("messages");
          scan(messages.openCursor(), (cursor) => track(cursor.update({ ...cursor.value, attachment_pending: 1 })));
        }
      }
      if (event.oldVersion >= 1 && event.oldVersion < 18) {
        const holds = db.createObjectStore("imap_identity_holds");
        scan(tx.objectStore("messages").openCursor(), (cursor) => {
          const m = cursor.value;
          const account = tx.objectStore("accounts").get(m.account_id);
          track(account, (owner) => {
            if (owner?.kind === "imap" && !String(m.provider_msg_id ?? "local:").startsWith("local:")) track(holds.put({ message_id: m.id, account_id: m.account_id }, m.id));
          });
        });
      }
      if (event.oldVersion >= 1 && event.oldVersion < 13) for (const name of ["send_copies", "send_copy_bytes"]) db.createObjectStore(name);
      if (event.oldVersion >= 1 && event.oldVersion < 15) for (const name of ["recipient_receipts", "recipient_receipt_parts"]) db.createObjectStore(name);
      if (event.oldVersion >= 1 && event.oldVersion < 12) for (const name of ["folders", "thread_folders", "folder_rebuilds"]) db.createObjectStore(name);
      // plan 87 (an image written by a later adapter's table list may have it already)
      if (event.oldVersion >= 1 && event.oldVersion < 21 && !db.objectStoreNames.contains("reminders")) db.createObjectStore("reminders");
      // plan 94 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 23 && !db.objectStoreNames.contains("scheduled_sends")) db.createObjectStore("scheduled_sends");
      // plan 116 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 24) for (const name of ["forward_eligible", "forwards", "forward_recipients"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plans 131, 132 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 27) for (const name of ["ai_new_mail", "ai_summaries"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 133 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 28) for (const name of ["writing_profiles", "writing_generations"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 141 (likewise)
      // plan 145 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 32 && !db.objectStoreNames.contains("ai_digests")) db.createObjectStore("ai_digests");
      // plan 179 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 33 && !db.objectStoreNames.contains("pins")) db.createObjectStore("pins");
      // plan 204 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 34) for (const name of ["ai_dated_mail", "dated_items"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 210 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 35 && !db.objectStoreNames.contains("dated_nothing_asked")) db.createObjectStore("dated_nothing_asked");
      // plan 210, iteration 4 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 36 && !db.objectStoreNames.contains("dated_mutes")) db.createObjectStore("dated_mutes");
      // plan 210, iteration 5 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 37 && !db.objectStoreNames.contains("dated_mute_pairs")) db.createObjectStore("dated_mute_pairs");
      // plan 215 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 38 && !db.objectStoreNames.contains("waiting_acts")) db.createObjectStore("waiting_acts");
      // plan 240 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 39 && !db.objectStoreNames.contains("shown_senders")) db.createObjectStore("shown_senders");
      // plan 249 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 40) for (const name of ["preference_verdicts", "wanted_items", "wanted_marks"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 259 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 41 && !db.objectStoreNames.contains("message_folders")) db.createObjectStore("message_folders");
      // plan 278 (likewise), and SQL v83's stamp: a mailbox with threads computed its facts with plan 17's rules (1)
      if (event.oldVersion >= 1 && event.oldVersion < 42) {
        if (!db.objectStoreNames.contains("person_rules")) db.createObjectStore("person_rules");
        track(tx.objectStore("threads").count(), (count) => {
          if (count > 0) track(tx.objectStore("settings").put({ key: "facts_rules", value_json: "1" }, "facts_rules"));
        });
      }
      // plan 282 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 43) for (const name of ["placements", "cls_kept_senders"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 280 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 44 && !db.objectStoreNames.contains("ai_owed_mail")) db.createObjectStore("ai_owed_mail");
      // plan 320 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 45) for (const name of ["sync_local", "sync_outbox", "sync_state"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 320's substrate review, G9: the mirror's values and anchors move to their own lazy store, indexed by anchor
      if (event.oldVersion < 46) upgradeSyncValues(db, tx, track, scan, event.oldVersion === 45);
      // plan 321 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 47 && !db.objectStoreNames.contains("filter_live")) db.createObjectStore("filter_live");
      if (event.oldVersion >= 1 && event.oldVersion < 48) for (const name of ["shared_sends", "send_reports"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 371, Astra's review (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 49 && !db.objectStoreNames.contains("send_cancels")) db.createObjectStore("send_cancels");
      // plan 464 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 50 && !db.objectStoreNames.contains("invitation_events")) db.createObjectStore("invitation_events");
      // plan 484 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 51) for (const name of ["route_evidence", "routes", "route_repairs", "route_rereads"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 475 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 54) for (const name of ["cal_calendars", "cal_events", "cal_instances"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      // plan 144 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 31 && !db.objectStoreNames.contains("ai_prepared_replies")) db.createObjectStore("ai_prepared_replies");
      // plan 142 (likewise)
      if (event.oldVersion >= 1 && event.oldVersion < 30) for (const name of ["ai_sent_mail", "followups"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      if (event.oldVersion >= 1 && event.oldVersion < 29) for (const name of ["ai_conversations", "ai_turns"]) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
      if (event.oldVersion < 20) {
        const counter = event.oldVersion === 0 ? tx.objectStore("category_counter") : db.createObjectStore("category_counter");
        let ceiling = 0;
        track(counter.put({ id: 1, last_id: 0 }, 1));
        const reserve = (id: unknown) => {
          if (typeof id === "number" && Number.isSafeInteger(id) && id > ceiling) {
            ceiling = id; track(counter.put({ id: 1, last_id: ceiling }, 1));
          }
        };
        for (const name of ["categories", "filters", "settings", "cat_batches", "cat_move_rows", "cat_move_examples", "cat_move_decisions"]) {
          scan(tx.objectStore(name).openCursor(), (cursor) => {
            const row = cursor.value as Row;
            if (name === "categories") reserve(row.id);
            else if (name === "filters") reserve(categoryReferenceCeiling(String(row.rule_json)));
            else if (name === "settings") { if (row.key === "import:pending") reserve(categoryReferenceCeiling(String(row.value_json))); }
            else if (name === "cat_batches") {
              try { reserve((JSON.parse(String(row.scope_json)) as { from?: unknown }).from); } catch { /* Preserve malformed legacy journals for their existing recovery path. */ }
            } else reserve(row.category_id);
          });
        }
      }
      if (event.oldVersion < 8) {
        open.transaction!.objectStore("ops").createIndex("flag_account_seq", ["account_id", "seq", "id"]);
        open.transaction!.objectStore("message_flag_intents").createIndex("flag_snapshots", ["snapshot_account_id", "message_id"]);
      }
    };
    if (!db.objectStoreNames.contains("meta")) {
      if (event.oldVersion !== 0) { refuse(new UncertainWriteError("unreadable")); return; }
      try {
        for (const t of PERSISTED) db.createObjectStore(t.name);
        db.createObjectStore("meta");
      } catch (error) { refuse(error); return; }
    }
    upgradeWrite = writeTransaction(tx, upgrade, () => { upgradeInspected = true; }).then(
      () => ({ ok: true }), (error: unknown) => ({ ok: false, error }),
    );
  };
  open.onblocked = () => {};
  let acquired: IDBDatabase | undefined;
  try {
    const db = await request(open);
    acquired = db;
    // another tab upgrading: let it (leadership makes this rare); this connection closes
    db.onversionchange = () => db.close();
    if (admissionFailed) throw admissionFailure;
    const outcome = await upgradeWrite;
    if (outcome && !outcome.ok) throw outcome.error;
    if (!upgradeInspected) throw new UncertainWriteError("unreadable");
    await assertCertain(db);
    return db;
  } catch (error) {
    acquired?.close();
    const outcome = await upgradeWrite;
    if (admissionFailed) throw admissionFailure;
    const failure = outcome && !outcome.ok ? outcome.error : error;
    if (!upgradeInspected || failure instanceof PartialCommit) throw new UncertainWriteError("unreadable", failure instanceof PartialCommit ? failure.original : failure);
    if (outcome && !outcome.ok) throw failure;
    if (error instanceof DOMException && error.name === "VersionError") {
      throw new Error(`Database schema is newer than this app (IndexedDB v${IDB_VERSION}). Update Terno.`);
    }
    throw error;
  }
}

/**
 * Version 46 (plan 320's substrate review, G9): `sync_values` and its multi-entry index of anchors (every new mailbox's
 * too). A version-45 mirror's rows keep their place, their value and anchors moved out, so a dev profile keeps its
 * mirror and queue.
 */
function upgradeSyncValues(db: IDBDatabase, tx: IDBTransaction, track: TrackRequest, scan: TrackCursor, move: boolean): void {
  const values = db.objectStoreNames.contains(SYNC_VALUES) ? tx.objectStore(SYNC_VALUES) : db.createObjectStore(SYNC_VALUES);
  if (!values.indexNames.contains(SYNC_ANCHOR_INDEX)) values.createIndex(SYNC_ANCHOR_INDEX, "anchor_keys", { multiEntry: true });
  if (!move) return;
  scan(tx.objectStore("sync_local").openCursor(), (cursor) => {
    const { value, anchors, ...slim } = cursor.value as Row;
    const list = typeof anchors === "string" ? (JSON.parse(anchors) as string[]) : null;
    track(values.put({ acct: slim.acct, kind: slim.kind, stable_key: slim.stable_key, value, anchors: list ? anchors : null, ...(list ? { anchor_keys: indexedAnchors(list).map((a) => anchorKey(slim.acct as string, a)) } : {}) }, cursor.primaryKey));
    track(cursor.update({ ...slim, anchored: list ? 1 : 0 }));
  });
}

/**
 * Version 2 (SQL v8): journaled move rows are keyed by their category too.
 * Rows of earlier moves came from the batch's single source (`from`).
 */
function upgradeMoveRows(tx: IDBTransaction, track: TrackRequest): void {
  const rows = tx.objectStore("cat_move_rows");
  track(tx.objectStore("cat_batches").getAll() as IDBRequest<Row[]>, (batches) => {
    const from = new Map(batches.map((b) => [b.id as number, (JSON.parse(b.scope_json as string) as { from?: number }).from]));
    track(rows.getAll() as IDBRequest<Row[]>, (all) => {
      track(rows.clear());
      for (const r of all) {
        const categoryId = from.get(r.batch_id as number);
        if (categoryId !== undefined) track(rows.put({ ...r, category_id: categoryId }, [r.batch_id as number, r.thread_id as number, categoryId]));
      }
    });
  });
}

/**
 * Version 4 (SQL v14, plan 17): the correspondents store. Thread rows keep
 * their shape: a missing `person` is a fact not computed yet, which the
 * backfill fills in after the store opens (slices, never this transaction).
 * A mailbox with threads starts it from its first phase; an empty one has
 * nothing to do.
 */
function upgradeFacts(db: IDBDatabase, tx: IDBTransaction, track: TrackRequest): void {
  if (!db.objectStoreNames.contains("correspondents")) db.createObjectStore("correspondents");
  track(tx.objectStore("threads").count(), (count) => {
    if (count > 0) track(tx.objectStore("settings").put({ key: "facts_backfill", value_json: JSON.stringify({ phase: "senders", after: 0 }) }, "facts_backfill"));
  });
}

/**
 * Version 3 (SQL v9): drafts v2. Existing drafts are format 1 (bodyText holds
 * everything) and take their conversation from the message they reply to.
 */
function upgradeDrafts(tx: IDBTransaction, track: TrackRequest): void {
  const drafts = tx.objectStore("drafts");
  const messages = tx.objectStore("messages");
  track(drafts.getAll() as IDBRequest<Row[]>, (all) => {
    for (const d of all) {
      const v2 = { thread_id: null, format: 1, mode: "new", bcc_json: "[]", subject_edited: 0, quoted_text: "", include_quote: 0, forward_of_message_id: null, ui_state: "open", revision: 1, ...d };
      if (d.in_reply_to_message_id == null) {
        track(drafts.put(v2, d.id as number));
        continue;
      }
      track(messages.get(d.in_reply_to_message_id as number) as IDBRequest<Row | undefined>, (m) => {
        track(drafts.put({ ...v2, mode: "reply", thread_id: (m?.thread_id as number | undefined) ?? null }, d.id as number));
      });
    }
  });
}

export async function idbExists(factory: IDBFactory, name: string): Promise<boolean> {
  if (typeof factory.databases === "function") return (await factory.databases()).some((d) => d.name === databaseName(name));
  return false;
}

const idbKey = (t: Table, key: Key): IDBValidKey => (t.spec.key.length === 1 ? (key as IDBValidKey) : (JSON.parse(key as string) as IDBValidKey));

export const EARLY_TABLES = PERSISTED.filter((t) => !t.lazy && t.early).map((t) => t.name);
export const LATE_TABLES = PERSISTED.filter((t) => !t.lazy && !t.early && !t.onDemand).map((t) => t.name);
/** plan 475: loaded whole on first use (`IdbMailStore.calendarLoaded`) */
export const ON_DEMAND_TABLES = PERSISTED.filter((t) => t.onDemand).map((t) => t.name);

type Snapshot = {
  tables: Map<string, Row[]>;
  meta: Record<string, unknown>;
  opKeys: IDBValidKey[];
  parts: Record<OpPartStore, OpPartImage>;
};

/** One completed physical snapshot; missing observable child success is refusal. */
function physicalSnapshot(idb: IDBDatabase, names: readonly string[]): Promise<Snapshot> {
  const hasOps = names.includes("ops"), split = hasOps && idb.version >= OP_STORAGE_VERSION;
  const scope = [...new Set([...names, "meta", ...(split ? OP_PART_STORES : [])])];
  return new Promise((resolve, reject) => {
    let tx: IDBTransaction;
    try { tx = idb.transaction(scope, "readonly"); }
    catch (error) { reject(error); return; }
    const tables = new Map<string, Row[]>();
    const parts: Record<OpPartStore, OpPartImage> = {
      op_control: { keys: [], values: [] },
      op_target: { keys: [], values: [] },
      op_error: { keys: [], values: [] },
    };
    let opKeys: IDBValidKey[] = [], metaKeys: IDBValidKey[] = [], metaValues: unknown[] = [];
    let failed = false, queued = false, accepted = 0, observed = 0;
    let failure: unknown;
    const abort = (error: unknown) => {
      if (!failed) { failed = true; failure = error; }
      try { tx.abort(); } catch { /* Actual completion still owns admission. */ }
    };
    const watch = <T>(r: IDBRequest<T>, receive: (value: T) => void) => {
      accepted++;
      r.addEventListener("error", () => abort(new UncertainWriteError("unreadable")));
      r.addEventListener("success", () => {
        try { receive(r.result); observed++; } catch (error) { abort(error); }
      });
    };
    tx.addEventListener("error", () => { failed = true; failure ??= new UncertainWriteError("unreadable"); }, true);
    tx.addEventListener("abort", () => reject(failure ?? new UncertainWriteError("unreadable")));
    tx.addEventListener("complete", () => {
      if (failed || !queued || accepted !== observed || metaKeys.length !== metaValues.length) {
        reject(failure ?? new UncertainWriteError("unreadable")); return;
      }
      if (metaKeys.some((key) => key === UNCERTAINTY_KEY)) { reject(new UncertainWriteError()); return; }
      resolve({ tables, opKeys, parts, meta: Object.fromEntries(metaKeys.map((key, i) => [String(key), metaValues[i]])) });
    });
    try {
      if (hasOps) inspectOpLayout(idb, tx);
      for (const name of names) watch(tx.objectStore(name).getAll() as IDBRequest<Row[]>, (rows) => tables.set(name, rows));
      watch(tx.objectStore("meta").getAllKeys(), (keys) => { metaKeys = keys; });
      watch(tx.objectStore("meta").getAll(), (values) => { metaValues = values; });
      if (hasOps) watch(tx.objectStore("ops").getAllKeys(), (keys) => { opKeys = keys; });
      if (split) for (const name of OP_PART_STORES) {
        watch(tx.objectStore(name).getAllKeys(), (keys) => { parts[name].keys = keys; });
        watch(tx.objectStore(name).getAll(), (values) => { parts[name].values = values; });
      }
      queued = true;
    } catch (error) { abort(error); }
  });
}

/** Reads logical tables eagerly, including effective operation controls. */
export async function loadAll(
  idb: IDBDatabase, mem: MemDb, timings: Record<string, number> = {},
  eager: readonly string[] = [...EARLY_TABLES, ...LATE_TABLES],
  yieldTo?: () => Promise<void>,
): Promise<Record<string, unknown>> {
  const started = performance.now();
  const image = await physicalSnapshot(idb, eager);
  timings.read = performance.now() - started;
  if (eager.includes("ops")) await decodeOpImage(image.opKeys, image.tables.get("ops")!, image.parts, yieldTo ? { yield: yieldTo } : undefined);
  let slice = performance.now();
  for (const name of eager) {
    const table = mem.table(name);
    for (const row of image.tables.get(name)!) {
      table.load(row);
      if (yieldTo && performance.now() - slice > 8) { await yieldTo(); slice = performance.now(); }
    }
  }
  timings.build = performance.now() - started - timings.read;
  return image.meta;
}

export async function writeMeta(idb: IDBDatabase, values: Record<string, unknown>): Promise<void> {
  if (Object.hasOwn(values, UNCERTAINTY_KEY)) throw new Error("The IndexedDB save marker is reserved");
  if (!Object.keys(values).length) return;
  const tx = idb.transaction("meta", "readwrite");
  await writeTransaction(tx, (track) => {
    for (const [k, v] of Object.entries(values)) track(tx.objectStore("meta").put(v, k));
  });
}

/** One readwrite transaction with every row a store command touched. Resolves once IndexedDB committed it. */
export async function persist(idb: IDBDatabase, commit: Committed, durability: "strict" | "relaxed", host?: { yield(): Promise<void> }, check?: () => void, bodyEpoch?: string): Promise<void> {
  const stores = [...commit.writes.keys()].filter((t) => !TABLES.find((s) => s.name === t.spec.name)?.memoryOnly);
  if (!stores.length) return;
  const plans = await prepareOpWrites(commit, host);
  const hasOps = stores.some((t) => t.spec.name === "ops");
  const names = [...new Set([...stores.map((t) => t.spec.name), "meta", ...(bodyEpoch === undefined ? [] : ["body_protocol"]), ...(hasOps ? OP_PART_STORES : [])])];
  check?.();
  const tx = idb.transaction(names, "readwrite", { durability });
  await writeTransaction(tx, (track) => {
    const write = () => {
      check?.();
    for (const table of stores) {
      if (table.spec.name === "ops") continue;
      for (const [key, row] of commit.writes.get(table)!) {
        if (row) track(tx.objectStore(table.spec.name).put(row, idbKey(table, key)));
        else track(tx.objectStore(table.spec.name).delete(idbKey(table, key)));
      }
    }
    const iterator = plans[Symbol.iterator]();
    const next = (): void => {
      const item = iterator.next();
      if (item.done) return;
      const plan = item.value;
      const body: [string, Row | null][] = [];
      if (plan.kind === "delete" || plan.kind === "base") {
        body.push(["ops", plan.kind === "base" ? plan.value : null]);
        for (const name of OP_PART_STORES) body.push([name, null]);
      } else {
        body.push(["op_control", plan.control]);
        if (plan.target) body.push(["op_target", plan.target]);
        if (plan.error) body.push(["op_error", plan.error]);
      }
      body.forEach(([name, value], i) => {
        const store = tx.objectStore(name);
        if (value === null) track(store.delete(plan.key), i === body.length - 1 ? next : undefined);
        else track(store.put(value, plan.key), i === body.length - 1 ? next : undefined);
      });
    };
    next();
    };
    if (bodyEpoch === undefined) write();
    else track(tx.objectStore("body_protocol").get(1), (row) => {
      if ((row?.epoch ?? "0") !== bodyEpoch) throw new BodyEpochChanged(true);
      write();
    });
  });
}

/** Lazy rows (bodies) by key, into memory: absent ones are remembered as absent. */
export async function readLazy(idb: IDBDatabase, t: Table, keys: readonly Key[]): Promise<void> {
  const missing = keys.filter((k) => !t.rows.has(k) && !t.absent.has(k));
  if (missing.length === 0) return;
  const tx = idb.transaction(t.spec.name, "readonly");
  const store = tx.objectStore(t.spec.name);
  const rows = await Promise.all(missing.map((k) => request(store.get(idbKey(t, k)) as IDBRequest<Row | undefined>)));
  missing.forEach((k, i) => {
    const row = rows[i];
    // a write may have landed meanwhile (commands are serialized, but be exact): memory wins
    if (t.rows.has(k)) return;
    if (row) t.load(row);
    else t.absent.add(k);
  });
}

/** Every key of a lazy table (body scans). */
export async function lazyKeys(idb: IDBDatabase, table: string): Promise<IDBValidKey[]> {
  const tx = idb.transaction(table, "readonly");
  return request(tx.objectStore(table).getAllKeys());
}

/** A range of a lazy table's rows in key order (sliced scans). */
export async function readLazyRange(idb: IDBDatabase, table: string, after: number | null, count: number): Promise<Row[]> {
  const tx = idb.transaction(table, "readonly");
  const range = after === null ? undefined : IDBKeyRange.lowerBound(after, true);
  return request(tx.objectStore(table).getAll(range, count) as IDBRequest<Row[]>);
}

/** Effective logical disk rows, after one completed admitted snapshot. */
export async function readAll(idb: IDBDatabase, host?: { yield(): Promise<void> }): Promise<Map<string, Row[]>> {
  const names = PERSISTED.filter((table) => !table.lazy).map((table) => table.name);
  const image = await physicalSnapshot(idb, names);
  await decodeOpImage(image.opKeys, image.tables.get("ops")!, image.parts, host);
  return image.tables;
}
