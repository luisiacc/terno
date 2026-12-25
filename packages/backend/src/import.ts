import { isNativeRef, senderEmail } from "@terno/core";
import { attachmentFingerprint, portableAttachmentFingerprint, exportAttachment, importAttachments, validateExportedAttachments } from "./attachments";
import { RpcError, type ExportedAttachment } from "@terno/core/rpc";
import { L } from "@terno/i18n";
import { sameSender, attachmentFilename, attachmentMime, attachmentCid, decodeText, forwardExcludedEntry, isDesignId, isStyleFont, MAX_RECIPIENTS, parseDraftSignature, parseForwardExcluded, signatureImages, signatureImageSchema, signatureSchema, snippetSchema, switchDesign, type DraftSignature, type Signature, type DesignId, type DesignPalettes, type Snippet, type Condition, type FilterAction, type FilterRule, type FilterSave } from "@terno/core";
import { aliasSignatureSchema, draftAddressSchema, exportCategorySchema, exportDraftSchema, exportFilterSchema, settingsPatchSchema, type ExportCategory, type ExportDraftItem, type ExportFilter, type DraftAddress, type ExportedDraft, type ExportFile, type ImportResult, type MailboxExport, type SettingsPatch, type AiSettings } from "@terno/core/rpc";
import type { DraftInput, DraftRow } from "@terno/store";
import { GAP, textToHtmlChunks } from "@terno/richtext/quote";
import { forwardingCategoryIds } from "./forwarding";
import type { BackendCore as Backend } from "./core";
import { pinKeyOrigins, readSettings, readStoredSettings, SettingsError, updateSettings, type SettingsStore } from "./settings";
import { importSnippets, listSnippets } from "./snippets";

const GENERAL_KEYS = [
  "theme",
  "design",
  "lightTheme",
  "darkTheme",
  "previousLightTheme",
  "previousDarkTheme",
  "designPalettes",
  "designFonts",
  "motionMs",
  "htmlMailAppearance",
  "customThemes",
  "density",
  "layout",
  "previewLines",
  "syncWindowDays",
  "autoCategorize",
  "language",
  // plan 41: the badge's switch (notifications and their preview only ever go off: settingsFrom)
  "dockBadge",
  // plan 207: the screen it opens on (a null, never asked, isn't carried: the question comes again)
  "firstScreen",
  "keepInboxCount",
  "accountCounts",
  // plan 170 (Codex critique #1): a sound turned off stays off on a new store
  "sendSound",
  // plan 444: so are the interface sounds, either way
  "uiSounds",
  // plan 333: hints turned off stay off
  "tips",
  // plan 188: how a person reaches the app (single-key shortcuts off) and Undo send, whole (on or off and its window)
  "characterKeys",
  "undoSend",
  "undoSendSeconds",
  // plan 456: the people pinned to People's top
  "peoplePinned",
] as const;

// the same limit drafts are saved with (plan 34, Codex review 6): an export always imports back
const addresses = draftAddressSchema.array().max(MAX_RECIPIENTS);

/** The settings an export carries, as a patch: each field only if valid on its own; secrets never travel. */
/** Plan 146: what's the user's own, and nothing of a local build's switch; plan 328: nor this Mac's Contacts switch; plan 423: nor the phone's preview lines; plan 427: nor its sender line; plan 454: nor its cards; plan 455: nor its swipes; plan 530: nor its Fun mode; plan 443: nor the sidebar's Accounts collapsed and the accounts kept in view (this install's ids). */
async function exportedSettings(store: SettingsStore) {
  const { phoneMailPush: _phoneMailPush, devAi: _devAi, contactPhotos: _contactPhotos, phonePreviewLines: _phonePreviewLines, phoneSenderLine: _phoneSenderLine, phoneListCards: _phoneListCards, phoneFunMode: _phoneFunMode, phoneSwipeRight: _phoneSwipeRight, phoneSwipeLeft: _phoneSwipeLeft, sidebarAccountsFolded: _sidebarAccountsFolded, sidebarPinnedAccounts: _sidebarPinnedAccounts, calendarWorkHours: _calendarWorkHours, calendarDefaults: _calendarDefaults, addAccountCalendar: _addAccountCalendar, ...settings } = await readStoredSettings(store);
  return settings;
}

function settingsFrom(raw: Record<string, unknown>, current: Parameters<typeof switchDesign>[0] & { localMode: boolean; hideAi: boolean; agents: { enabled: boolean }; errorReports: string; senderIcons: boolean; remoteImages: string; notifications: boolean; notificationPreview: boolean; ai: Pick<AiSettings, "provider" | "baseURL" | "preset"> }): { general: SettingsPatch; ai: SettingsPatch["ai"]; aiLeftOut: boolean } {
  const general: Record<string, unknown> = {};
  // plan 248 (Codex critique #11): a style's font that isn't one (a family with a quote, a style this build doesn't
  // know) drops only itself, not every style's
  const fonts = raw.designFonts;
  if (fonts && typeof fonts === "object" && !Array.isArray(fonts)) raw = { ...raw, designFonts: Object.fromEntries(Object.entries(fonts).filter(([d, f]) => isDesignId(d) && isStyleFont(f))) };
  for (const key of GENERAL_KEYS) {
    // plan 207: a file never asked carries no answer (null would undo this install's)
    if (raw[key] === undefined || (key === "firstScreen" && raw[key] === null)) continue;
    const r = settingsPatchSchema.safeParse({ [key]: raw[key] });
    if (r.success) general[key] = (r.data as Record<string, unknown>)[key];
  }
  // plan 15: a file from before designs carries the palettes then chosen: like this install's own, they become "previous", and Lumen applies
  if (raw.design === undefined) {
    for (const [from, to] of [["lightTheme", "previousLightTheme"], ["darkTheme", "previousDarkTheme"]] as const) {
      if (general[from] !== undefined) general[to] = general[from] === "design" ? null : general[from];
      delete general[from];
    }
  }
  // plan 138 (Codex critique #2): what this install remembers stays unless the file says otherwise, and the style the file replaces keeps its colors
  if (general.design !== undefined || general.designPalettes !== undefined) {
    const design = general.design as DesignId | undefined;
    const kept = design !== undefined && design !== current.design ? switchDesign(current, design).designPalettes : current.designPalettes;
    general.designPalettes = { ...kept, ...(general.designPalettes as DesignPalettes | undefined) };
  }
  // a file never makes this install less private: local mode can come on, agents can go off
  if (raw.localMode === true && !current.localMode) general.localMode = true;
  // plan 183 (Codex critique #5): only off, as a partial patch merged onto what is stored when it is written, so it can't
  // undo a change made meanwhile; the level is never imported
  if ((raw.agents as { enabled?: unknown } | undefined)?.enabled === false && current.agents.enabled) general.agents = { enabled: false };
  // plan 505: AI can be hidden by a file, never shown again by one (every file says which)
  if (raw.hideAi === true && !current.hideAi) general.hideAi = true;
  if (raw.errorReports === "never" && current.errorReports !== "never") general.errorReports = "never";
  // plan 22: website icons can go off, never on
  if (raw.senderIcons === false && current.senderIcons) general.senderIcons = false;
  // plan 37: remote images load in either mode now, so "always" only comes from this install's own switch
  if (raw.remoteImages === "ask" && current.remoteImages === "always") general.remoteImages = "ask";
  // plan 41 (Codex code review #1): notifications and what they show can go off, never on (the web's storage switch keeps them off)
  if (raw.notifications === false && current.notifications) general.notifications = false;
  if (raw.notificationPreview === false && current.notificationPreview) general.notificationPreview = false;
  const ai = raw.ai as { provider?: unknown; model?: unknown; baseURL?: unknown; preset?: unknown } | undefined;
  const parsed = ai ? settingsPatchSchema.safeParse({ ai: { provider: ai.provider, model: ai.model, baseURL: ai.baseURL ?? null, preset: ai.preset ?? null } }) : null;
  const next = parsed?.success ? parsed.data.ai : undefined;
  // plan 426: a file never sends mail somewhere new. A destination that runs without a key (a custom endpoint, a local
  // server) comes in only as this install's own; one that needs a key runs only once the user saved one for its
  // endpoint (pinKeyOrigins), and none comes in a file
  // (as it would be once written: a file that names no provider keeps this install's and may still move its endpoint)
  const provider = next?.provider ?? current.ai.provider;
  const baseURL = (next?.baseURL !== undefined ? next.baseURL : current.ai.baseURL) ?? null;
  const preset = (next?.preset !== undefined ? next.preset : current.ai.preset) ?? null;
  const mine = provider === current.ai.provider && baseURL === (current.ai.baseURL ?? null) && preset === (current.ai.preset ?? null);
  // (the providers that send to whichever server their settings name and need no key; the fake one sends nothing, JEV's endpoint is fixed)
  const anywhere = provider === "ollama" || provider === "lmstudio" || (provider === "compatible" && (preset ?? "custom") === "custom");
  const leftOut = next !== undefined && !mine && anywhere;
  return { general: general as SettingsPatch, ai: leftOut ? undefined : next, aiLeftOut: leftOut };
}

/** What can't be re-synced, as a file (format 2): drafts whole, what they answer or forward by Message-ID. */
export async function exportMailbox(b: Backend): Promise<MailboxExport> {
  const store = b.store;
  const accounts = await store.accounts.list();
  const emailOf = (id: number) => accounts.find((a) => a.id === id)?.email ?? null;
  const ref = (id: number | null) => (id === null ? Promise.resolve(null) : store.drafts.messageRef(id));
  const drafts: ExportedDraft[] = [];
  let attachmentBytes = 0;
  const exportParts = async (accountId: number, refs: import("@terno/core").AttachmentRef[]) => {
    const parts: ExportedAttachment[] = [];
    for (const ref of refs) {
      attachmentBytes += ref.size;
        if (attachmentBytes > 32 * 1024 * 1024) throw new RpcError("BAD_REQUEST", L("attachments.backupTooLarge"));
      parts.push(await exportAttachment(store, accountId, ref, () => b.yieldTurn()));
    }
    return parts;
  };
  for (const d of await store.drafts.list()) {
    const context = d.reply_context_json ? JSON.parse(d.reply_context_json) as import("@terno/core/rpc").ReplyContext : null;
    const sourceAccountEmail = context ? emailOf(context.sourceAccountId) : null;
    const sourceRef = context ? (await ref(context.sourceId) ?? context.rfcMessageId ?? null) : null;
    const forwardSource = d.mode === "forward" && d.forward_of_message_id != null ? await store.drafts.messageSource(d.forward_of_message_id) : null;
    const forwardOfAccountEmail = forwardSource && forwardSource.accountId !== d.account_id ? emailOf(forwardSource.accountId) : null;
    drafts.push({
      ...(context ? { replyContext: { subject: context.subject, sourceAccountEmail, rfcMessageId: sourceRef } } : {}),
      accountEmail: emailOf(d.account_id),
      mode: d.mode,
      to: JSON.parse(d.to_json) as DraftAddress[],
      cc: JSON.parse(d.cc_json) as DraftAddress[],
      bcc: JSON.parse(d.bcc_json) as DraftAddress[],
      subject: d.subject,
      subjectEdited: d.subject_edited === 1,
      bodyText: d.body_text,
      bodyHtml: d.body_html,
      attachments: await exportParts(d.account_id, JSON.parse(d.attachments_json ?? "[]")),
      quotedText: d.quoted_text,
      includeQuote: d.include_quote === 1,
      inReplyTo: await ref(d.in_reply_to_message_id),
      forwardOf: forwardSource ? forwardSource.rfcMessageId : await ref(d.forward_of_message_id),
      ...(forwardOfAccountEmail ? { forwardOfAccountEmail } : {}),
      uiState: d.ui_state,
      updatedAt: d.updated_at,
      sendAs: portableSender(d.send_as),
      signature: parseDraftSignature(d.signature_json ?? null),
      ...(d.mode === "forward" && { forwardExcluded: parseForwardExcluded(d.forward_excluded_json ?? null)?.map((e) => forwardExcludedEntry(e, true)) ?? null }),
    });
  }
  const waiting = await pendingOf(store);
  for (const pending of waiting.drafts) {
    const to = addresses.safeParse(pending.to), cc = addresses.safeParse(pending.cc), bcc = addresses.safeParse(pending.bcc ?? []);
    if (!to.success || !cc.success || !bcc.success) throw new RpcError("BAD_REQUEST", L("errors.replySourceGone"));
    for (const part of pending.attachments ?? []) attachmentBytes += part.size;
    if (attachmentBytes > 32 * 1024 * 1024) throw new RpcError("BAD_REQUEST", L("attachments.backupTooLarge"));
    drafts.push({ ...pending, to: to.data, cc: cc.data, bcc: bcc.data, updatedAt: 0 });
  }
  const ops: MailboxExport["ops"] = [];
  for (const o of await store.ops.recent(100_000)) {
    if (o.state === "succeeded") continue;
    const payload = JSON.parse(o.payload_json);
    const target = JSON.parse(o.target_json);
    if (o.kind === "send") {
      delete payload.aliasDraft;
      delete payload.smtpSender;
      delete target.smtpSender;
    }
    if (o.kind === "send" && payload.attachments?.length) payload.attachments = await exportParts(o.account_id, payload.attachments);
    ops.push({ accountEmail: emailOf(o.account_id), kind: o.kind, state: o.state, createdAt: o.created_at, lastError: o.last_error === null ? null : decodeText(o.last_error).message, target, payload });
    await b.yieldTurn();
  }
  return {
    format: "terno-export",
    version: drafts.some((d) => isNativeRef(d.sendAs)) ? 3 : 2,
    exportedAt: b.now(),
    app: b.options.version,
    accounts: accounts.map((a) => ({ id: a.id, email: a.email, kind: a.kind, displayName: a.displayName })),
    // plan 321's names and times are this account's devices' own: a file carries what it always did
    categories: (await store.categories.list()).map(({ syncId: _s, forward, ...c }) => ({ ...c, ...(forward && { forward: { addresses: forward.addresses, enabled: forward.enabled } }) })),
    filters: (await store.filters.list()).map(({ syncId: _s, forwardSince: _f, learnedKey: _l, ...f }) => f),
    settings: await exportedSettings(store),
    drafts,
    snippets: await listSnippets(store),
    ...(await exportedSignatures(b, drafts, waiting.signatureDefaults)),
    ops,
  };
}

/** Plan 351: the signatures, the pictures they and the drafts' own copies name, and each account's defaults by address. */
async function exportedSignatures(b: Backend, drafts: readonly { signature?: DraftSignature | null }[], waiting: MailboxExport["signatureDefaults"] = []): Promise<Pick<MailboxExport, "signatures" | "signatureImages" | "signatureDefaults">> {
  const list = await b.signatures.list();
  const named = new Set([...list.map((s) => s.html), ...drafts.map((d) => d.signature?.html ?? "")].flatMap((html) => signatureImages(html)));
  const signatureImagesOut: Record<string, { mime: string; data: string }> = {};
  for (const hash of named) {
    const img = await b.signatures.image(hash);
    if (img) signatureImagesOut[hash] = img;
  }
  const signatureDefaults = (await b.store.accounts.list()).map((a) => ({ email: a.email, new: a.signatureNew, reply: a.signatureReply, ...(a.aliasSignatures?.length && { aliases: a.aliasSignatures.filter((s) => !isNativeRef(s.email)) }) }));
  return { signatures: list, signatureImages: signatureImagesOut, signatureDefaults: mergeDefaults(waiting, signatureDefaults) };
}

/** Plan 351: a file's signatures (as snippets: one whose id or name is here stays as it is), pictures first, then defaults. */
async function importSignatures(b: Backend, file: ExportFile, items: readonly Signature[]): Promise<{ added: number; defaults: MailboxExport["signatureDefaults"] }> {
  for (const value of Object.values(file.signatureImages ?? {})) {
    const img = signatureImageSchema.safeParse(value);
    // each picture is checked again by its bytes; one that won't go in leaves its signature without it
    if (img.success) await b.signatures.putImage(img.data.data).catch(() => null);
    await b.yieldTurn();
  }
  const added = items.length ? await b.signatures.importItems(items) : 0;
  const ids = new Set((await b.signatures.list()).map((s) => s.id));
  const wanted = new Map<string, MailboxExport["signatureDefaults"][number]>();
  for (const raw of file.signatureDefaults) {
    const d = raw as { email?: unknown; new?: unknown; reply?: unknown; aliases?: unknown } | null;
    if (typeof d?.email !== "string" || d.email.length > 320) continue;
    const pick = (v: unknown) => (typeof v === "string" && ids.has(v) ? v : null);
    const aliases = Array.isArray(d.aliases) ? d.aliases.slice(0, 200).flatMap((aliasSignature: unknown) => {
      const parsed = aliasSignatureSchema.safeParse(aliasSignature);
      const choice = parsed.success && parsed.data;
      return choice && pick(choice.id) ? [choice] : [];
    }) : [];
    wanted.set(d.email.toLowerCase(), { email: d.email, new: pick(d.new), reply: pick(d.reply), aliases });
  }
  return { added, defaults: [...wanted.values()] };
}

type Defaults = MailboxExport["signatureDefaults"];

function mergeDefaults(older: Defaults = [], newer: Defaults = []): Defaults {
  const byAccount = new Map<string, Defaults[number]>();
  for (const next of [...older, ...newer]) {
    const key = next.email.toLowerCase();
    const prev = byAccount.get(key);
    if (!prev) byAccount.set(key, next);
    else {
      const choices = [...(prev.aliases ?? []), ...(next.aliases ?? [])];
      const aliases = [...new Map(choices.map((choice) => [choice.mode + ":" + choice.email.toLowerCase(), choice])).values()].slice(-200);
      byAccount.set(key, { email: next.email, new: next.new ?? prev.new, reply: next.reply ?? prev.reply, ...(aliases.length && { aliases }) });
    }
  }
  return [...byAccount.values()].slice(-1000);
}

async function restoreDefaults(b: Backend, defaults: Defaults): Promise<Defaults> {
  const wanted = new Map(defaults.map((d) => [d.email.toLowerCase(), d]));
  const ids = new Set((await b.signatures.list()).map((s) => s.id));
  let touched = false;
  for (const a of await b.store.accounts.list()) {
    const w = wanted.get(a.email.toLowerCase());
    if (!w) continue;
    wanted.delete(a.email.toLowerCase());
    if (a.kind === "gmail") for (const aliasSignature of w.aliases ?? []) {
      if (isNativeRef(aliasSignature.email) || !aliasSignature.id || !ids.has(aliasSignature.id)) continue;
      if (a.aliasSignatures?.some((s) => sameSender(s.email, aliasSignature.email) && s.mode === aliasSignature.mode)) continue;
      await b.store.accounts.update(a.id, { aliasSignature });
      touched = true;
    }
    const signatureNew = w.new && ids.has(w.new) ? w.new : null;
    const signatureReply = w.reply && ids.has(w.reply) ? w.reply : null;
    if (a.signatureNew || a.signatureReply || (!signatureNew && !signatureReply)) continue;
    await b.signatures.setDefaults(a, { signatureNew, signatureReply });
    touched = true;
  }
  if (touched) await b.emitAccounts();
  return [...wanted.values()].filter((w) => w.aliases?.length);
}

type ExportDraft = ExportDraftItem;
/** A filter whose account conditions wait for their mailboxes: the old ids and the addresses they meant. */
interface PendingFilter {
  name: string;
  enabled: boolean;
  source: "manual" | "ai" | "learned";
  auto?: boolean;
  rule: FilterRule;
  accountEmails: Record<string, string>;
}
interface Pending {
  signatureDefaults?: Defaults;
  drafts: ExportDraft[];
  filters: PendingFilter[];
}
const PENDING = "import:pending";
const emptyPending: Pending = { drafts: [], filters: [] };
const isPendingEmpty = (p: Pending): boolean =>
  Boolean(
    p &&
    Array.isArray(p.drafts) &&
    Array.isArray(p.filters) &&
    (p.signatureDefaults === undefined || Array.isArray(p.signatureDefaults)) &&
    !p.drafts.length &&
    !p.filters.length &&
    !p.signatureDefaults?.length,
  );
// plan 566: once a store is known to have no pending import items, routine sync passes skip reading import:pending
// until savePending writes again; direct restorePending callers still read fresh. Pending read/restore/save sequences
// serialize per store so concurrent imports and sync restores cannot drop items or cache a stale empty read.
const pendingEmpty = new WeakSet<Backend["store"]>();
const pendingChains = new WeakMap<Backend["store"], Promise<unknown>>();
function serialPending<T>(store: Backend["store"], work: () => Promise<T>): Promise<T> {
  const prev = pendingChains.get(store) ?? Promise.resolve();
  const run = prev.then(work, work);
  pendingChains.set(store, run.then(() => undefined, () => undefined));
  return run;
}
const pendingOf = (store: Backend["store"]) => store.settings.get<Pending>(PENDING, emptyPending);
async function savePending(store: Backend["store"], p: Pending): Promise<void> {
  pendingEmpty.delete(store);
  await store.settings.set(PENDING, p);
  if (isPendingEmpty(p)) pendingEmpty.add(store);
}
/** Both lists, each item once. */
function mergePending(a: Pending, b: Pending): Pending {
  const uniq = <T,>(xs: T[]) => [...new Map(xs.map((x) => [JSON.stringify(x), x])).values()];
  return { signatureDefaults: mergeDefaults(a.signatureDefaults, b.signatureDefaults), drafts: uniq([...a.drafts, ...b.drafts]), filters: uniq([...a.filters, ...b.filters]) };
}

/**
 * Puts in what has its mailbox here: filters whose every account condition
 * names a connected address (remapped to it), drafts of connected mailboxes.
 * A reply or forward whose original hasn't synced yet waits, unless `final`
 * for its account (its first sync is done): then it comes in as a new message.
 * Returns what still waits.
 */
async function attachmentKeys(b: Backend, accountId: number, refs: import("@terno/core").AttachmentRef[]): Promise<unknown[]> {
  const keys = [];
  for (const ref of refs) keys.push([attachmentFilename(ref.filename), attachmentMime(ref.mime), ref.size, attachmentCid(ref.contentId), await attachmentFingerprint(b.store, accountId, ref, () => b.yieldTurn())]);
  return keys;
}

async function restoreInto(b: Backend, items: Pending, options: { final: boolean | number }): Promise<{ filters: number; existingFilters: number; turnedOff: string[]; drafts: number; left: Pending }> {
  const store = b.store;
  const now = b.now();
  const accounts = await store.accounts.list();
  const idOf = (email: string) => accounts.find((a) => a.email === email.toLowerCase())?.id;
  const left: Pending = { drafts: [], filters: [] };
  const same = new Set((await store.filters.list()).map((f) => `${f.name}\n${JSON.stringify(f.rule)}`));
  const turnedOff: string[] = [];
  let filters = 0;
  let existingFilters = 0;
  // in time slices: thousands of filters or drafts must not hold the event loop (interactive RPCs keep flowing)
  await b.runSliced(items.filters, 50, async (chunk) => {
    // plan 426: a filter that files into a category forwarded here comes in turned off (forwarding is the user's own
    // choice), as the categories are when its slice saves (a forward synced on meanwhile counts)
    const forwarding = await forwardingCategoryIds(store);
    const saves: FilterSave[] = [];
    for (const f of chunk) {
      const ids = Object.fromEntries(Object.entries(f.accountEmails).map(([old, email]) => [old, idOf(email)]));
      if (Object.values(ids).some((id) => id === undefined)) {
        left.filters.push(f);
        continue;
      }
      const conditions = f.rule.conditions.map((c): Condition => (c.field === "account" ? { ...c, value: ids[String(c.value)]! } : c));
      const actions = f.rule.actions.map((a): FilterAction => (a.type === "moveToFolder" ? { ...a, accountId: ids[String(a.accountId)]! } : a));
      const rule: FilterRule = { ...f.rule, conditions, actions };
      const key = `${f.name}\n${JSON.stringify(rule)}`;
      if (same.has(key)) {
        existingFilters++;
        continue;
      }
      same.add(key);
      // plan 321 §4: recorded for the account's other devices (resolved by name to local ids, which carry their names everywhere)
      // plan 116: forwarding comes in turned off (the user turns it on where it is): an import never sends mail elsewhere,
      // here or on another device (plan 321 review G5: paused in its record, approved nowhere, stopped in its own save)
      const feedsForward = f.enabled && rule.actions.some((a) => a.type === "addCategory" && forwarding.has(a.categoryId));
      if (feedsForward) turnedOff.push(f.name);
      saves.push({ name: f.name, enabled: f.enabled && !feedsForward, source: f.source, auto: f.auto ?? false, rule, ...(rule.actions.some((a) => a.type === "forward") && { forwardPaused: true }) });
    }
    filters += (await b.categorySync.recorded.filters.saveAll(saves, now)).length;
  });
  let drafts = 0;
  const present = new Set<string>();
  for (const d of await store.drafts.list()) present.add(await draftKey(b, d));
  await b.runSliced(items.drafts, 50, async (chunk) => {
    for (const d of chunk) {
      const accountId = d.accountEmail ? idOf(d.accountEmail) : undefined;
      if (accountId === undefined) {
        left.drafts.push(d);
        continue;
      }
      const sourceAccount = d.replyContext
        ? (d.replyContext.sourceAccountEmail ? idOf(d.replyContext.sourceAccountEmail) : undefined)
        : d.mode === "forward" && d.forwardOfAccountEmail
          ? idOf(d.forwardOfAccountEmail)
          : accountId;
      if (d.replyContext && (sourceAccount === undefined || !d.replyContext.rfcMessageId || !await store.drafts.findMessage(sourceAccount, d.replyContext.rfcMessageId))) { left.drafts.push(d); continue; }
      if (d.mode === "forward" && d.forwardOfAccountEmail && sourceAccount === undefined) { left.drafts.push(d); continue; }
      const draft = await draftFrom(b, accountId, d, sourceAccount);
      if (!draft) continue;
      const final = options.final === true || options.final === accountId;
      if (draft.mode === "new" && d.mode !== "new" && !final) {
        left.drafts.push(d);
        continue;
      }
      const keys = [];
      for (const part of d.attachments ?? []) keys.push([attachmentFilename(part.filename), attachmentMime(part.mime), part.size, attachmentCid(part.contentId), await portableAttachmentFingerprint(part, () => b.yieldTurn())]);
      const key = await draftKey(b, draft, keys);
      if (present.has(key)) {
        continue;
      }
      present.add(key);
      draft.attachments = await importAttachments(store, accountId, d.attachments ?? [], now, () => b.yieldTurn());
      try { await store.drafts.save(draft, now); }
      catch (error) { for (const ref of draft.attachments ?? []) await store.attachments.discard(accountId, ref.assetId).catch(() => {}); throw error; }
      drafts++;
    }
  });
  return { filters, existingFilters, turnedOff, drafts, left };
}

/**
 * A mailbox was connected (or finished its first sync, `final`): what an
 * import kept for it goes in now. Cheap when nothing waits.
 */
export async function restorePending(b: Backend, final: number | false = false, options?: { fromSync?: boolean }): Promise<void> {
  if (options?.fromSync && pendingEmpty.has(b.store)) return;
  await serialPending(b.store, async () => {
    if (options?.fromSync && pendingEmpty.has(b.store)) return;
    const pending = await pendingOf(b.store);
    if (isPendingEmpty(pending)) {
      pendingEmpty.add(b.store);
      return;
    }
    pendingEmpty.delete(b.store);
    const r = await restoreInto(b, pending, { final });
    if (pending.signatureDefaults?.length) r.left.signatureDefaults = await restoreDefaults(b, pending.signatureDefaults);
    await savePending(b.store, r.left);
    if (r.drafts) b.server.emit("drafts", { reason: "import" });
  });
}

/** What makes two drafts the same draft: where it goes, from where, and everything written in it. */
async function draftKey(b: Backend, d: DraftInput | DraftRow, portableKeys?: unknown[]): Promise<string> {
  const norm = (list: unknown) => (list as DraftAddress[]).map((a) => [a.name, a.email, a.auto === true]);
  const contextKey = (c: import("@terno/core/rpc").ReplyContext | null | undefined) => c ? [c.subject, c.sourceId, c.sourceAccountId] : null;
  const excludedKey = (mode: string, list: readonly import("@terno/core").ForwardExcludedEntry[] | null | undefined) =>
    mode === "forward" && list ? list.map((e) => forwardExcludedEntry(e, true)).sort((a, x) => JSON.stringify(a).localeCompare(JSON.stringify(x))) : null;
  if ("account_id" in d) {
    return JSON.stringify([d.account_id, portableSender(d.send_as)?.toLowerCase() ?? null, d.mode, d.subject, d.body_text, d.body_html, d.quoted_text, await attachmentKeys(b, d.account_id, JSON.parse(d.attachments_json ?? "[]")), norm(JSON.parse(d.to_json)), norm(JSON.parse(d.cc_json)), norm(JSON.parse(d.bcc_json)), contextKey(d.reply_context_json ? JSON.parse(d.reply_context_json) : null), JSON.stringify(parseDraftSignature(d.signature_json ?? null)), excludedKey(d.mode, parseForwardExcluded(d.forward_excluded_json ?? null))]);
  }
  return JSON.stringify([d.accountId, portableSender(d.sendAs)?.toLowerCase() ?? null, d.mode, d.subject, d.bodyText, d.bodyHtml ?? "", d.quotedText ?? "", portableKeys ?? await attachmentKeys(b, d.accountId, d.attachments ?? []), norm(d.to), norm(d.cc), norm(d.bcc ?? []), contextKey(d.replyContext), JSON.stringify(d.signature ?? null), excludedKey(d.mode ?? "new", d.forwardExcluded)]);
}

/**
 * A draft from a file, for an account here. A reply or forward whose
 * original is here (by Message-ID) comes back as itself; otherwise it is a
 * new message whose kept quote joins its text, so nothing it would have sent
 * is hidden or lost.
 */
async function draftFrom(b: Backend, accountId: number, d: ExportDraft, sourceAccountId = accountId): Promise<DraftInput | null> {
  const to = addresses.safeParse(d.to);
  const cc = addresses.safeParse(d.cc);
  const bcc = addresses.safeParse(d.bcc ?? []);
  if (!to.success || !cc.success || !bcc.success) return null;
  const base = { accountId, sendAs: d.sendAs ?? null, to: to.data, cc: cc.data, bcc: bcc.data, subject: d.subject, subjectEdited: d.subjectEdited, uiState: d.uiState, signature: d.signature ?? null };
  const ref = d.mode === "forward" ? d.forwardOf : d.mode === "new" ? null : d.replyContext?.rfcMessageId ?? d.inReplyTo;
  const original = ref ? await b.store.drafts.findMessage(sourceAccountId, ref) : null;
  if (original) {
    return {
      ...base,
      mode: d.mode,
      ...(d.replyContext ? { replyContext: { subject: d.replyContext.subject, sourceId: original.id, sourceAccountId, rfcMessageId: d.replyContext.rfcMessageId } } : {}),
      threadId: d.mode === "forward" && sourceAccountId !== accountId ? null : original.threadId,
      bodyText: d.bodyText,
      bodyHtml: d.bodyHtml,
      quotedText: d.quotedText,
      includeQuote: d.includeQuote,
      inReplyToMessageId: d.mode === "forward" ? null : original.id,
      forwardOfMessageId: d.mode === "forward" ? original.id : null,
      ...(d.mode === "forward" && { forwardExcluded: d.forwardExcluded ?? null }),
    };
  }
  const keepQuote = d.includeQuote && d.quotedText;
  const body = keepQuote ? [d.bodyText.replace(/\s+$/, ""), d.quotedText].filter(Boolean).join("\n\n") : d.bodyText;
  // a rich draft gets its quote in the HTML too (as lines and nested quotes), so what it would have sent stays;
  // converted in pieces with a turn between them (a quote can be megabytes: never one long block of the event loop)
  let html = d.bodyHtml;
  if (d.bodyHtml && keepQuote) {
    html = `${d.bodyHtml}${GAP}`;
    for (const piece of textToHtmlChunks(d.quotedText)) {
      html += piece;
      await b.yieldTurn();
    }
  }
  return { ...base, mode: "new", threadId: null, bodyText: body, bodyHtml: html, quotedText: "", includeQuote: false, inReplyToMessageId: null, forwardOfMessageId: null };
}

/** The items of a list that are valid, read in time slices (a large file must not hold the event loop); `bad` gets what isn't. */
async function valid<T>(b: Backend, items: readonly unknown[], schema: { safeParse(x: unknown): { success: true; data: T } | { success: false } }, bad?: (item: unknown) => void, initialSize = 200): Promise<T[]> {
  const out: T[] = [];
  await b.runSliced(items, initialSize, (chunk) => {
    for (const item of chunk) {
      const r = schema.safeParse(item);
      if (r.success) out.push(r.data);
      else bad?.(item);
    }
  });
  return out;
}

export async function importMailbox(b: Backend, file: ExportFile): Promise<ImportResult> {
  const store = b.store;
  const skipped: string[] = [];
  const named = (item: unknown) => skipped.push(String((item as { name?: unknown } | null)?.name ?? "?"));
  const data = {
    accounts: file.accounts,
    settings: file.settings,
    categories: await valid<ExportCategory>(b, file.categories, exportCategorySchema),
    filters: await valid<ExportFilter>(b, file.filters, exportFilterSchema, named),
    drafts: await valid<ExportDraftItem>(b, file.drafts, exportDraftSchema, (item) => {
      if (item && typeof item === "object" && "attachments" in item) throw new RpcError("BAD_REQUEST", L("attachments.invalidBackup"));
    }, 8),
    snippets: await valid<Snippet>(b, file.snippets, snippetSchema),
    signatures: await valid<Signature>(b, file.signatures, signatureSchema),
  };

  let attachmentBytes = 0;
  const connected = new Set((await store.accounts.list()).map((a) => a.email.toLowerCase()));
  await b.runSliced(data.drafts, 8, async (chunk) => {
    for (const d of chunk) {
      if (d.attachments?.length && (!d.accountEmail || !connected.has(d.accountEmail.toLowerCase()))) throw new RpcError("BAD_REQUEST", L("attachments.connectBeforeImport"));
      attachmentBytes += (d.attachments ?? []).reduce((n, a) => n + a.size, 0);
      if (attachmentBytes > 32 * 1024 * 1024) throw new RpcError("BAD_REQUEST", L("attachments.backupTooLarge"));
      await validateExportedAttachments(d.attachments ?? [], () => b.yieldTurn());
    }
  });

  // categories: the same name (any case) is the same category; new ones are created in time slices
  const existing = await store.categories.list();
  const byName = new Map(existing.map((c) => [c.name.toLocaleLowerCase(), c.id]));
  const categoryIds = new Map<number, number>();
  const toCreate: ExportCategory[] = [];
  for (const c of [...data.categories].sort((x, y) => (x.position ?? 0) - (y.position ?? 0))) {
    const known = byName.get(c.name.toLocaleLowerCase());
    if (known !== undefined) categoryIds.set(c.id, known);
    else if (!toCreate.some((x) => x.name.toLocaleLowerCase() === c.name.toLocaleLowerCase())) toCreate.push(c);
  }
  let added = 0;
  await b.runSliced(toCreate, 50, async (chunk) => {
    for (const c of chunk) {
      // a category you already have keeps your settings; a new one comes with the file's (one from before plan 83 was shown)
      // plan 321 §4: recorded for the account's other devices; its forward comes in off, as always
      const recorded = b.categorySync.recorded;
      const made = await recorded.categories.create(c.name, c.color, { showInInbox: c.showInInbox !== false });
      if (c.autoApply === false) await recorded.categories.update(made.id, { autoApply: false });
      if (c.aiNote) await recorded.categories.update(made.id, { aiNote: c.aiNote });
      if (c.forward) await recorded.forwards.setCategory(made.id, { addresses: c.forward.addresses, enabled: false }, b.now());
      byName.set(c.name.toLocaleLowerCase(), made.id);
      added++;
    }
  });
  for (const c of data.categories) categoryIds.set(c.id, byName.get(c.name.toLocaleLowerCase())!);
  if (added) b.server.emit("categories", await store.categories.list());

  // filters: categories remapped; mailboxes by address. One naming a mailbox not connected yet waits for it (pending).
  const emailOfOld = new Map(data.accounts.flatMap((a) => (a.id === undefined ? [] : [[a.id, a.email.toLowerCase()] as const])));
  const waitingFilters: PendingFilter[] = [];
  for (const f of data.filters) {
    let ok = true;
    const actions = f.rule.actions.flatMap((a): FilterAction[] => {
      if (a.type !== "addCategory") return [a];
      const to = categoryIds.get(a.categoryId);
      if (to === undefined) ok = false;
      return to === undefined ? [] : [{ ...a, categoryId: to }];
    });
    const emails: Record<string, string> = {};
    for (const c of f.rule.conditions) {
      if (c.field !== "account") continue;
      const email = emailOfOld.get(c.value);
      if (email === undefined) ok = false;
      else emails[String(c.value)] = email;
    }
    // plan 128: a folder's account, the same way (its key is the server's: it comes along as it is)
    for (const a of actions) {
      if (a.type !== "moveToFolder") continue;
      const email = emailOfOld.get(a.accountId);
      if (email === undefined) ok = false;
      else emails[String(a.accountId)] = email;
    }
    if (!ok || actions.length === 0) skipped.push(f.name);
    else waitingFilters.push({ name: f.name, enabled: f.enabled, source: f.source, auto: f.auto ?? false, rule: { ...f.rule, actions }, accountEmails: emails });
  }

  // drafts and filters that need a mailbox go in now if it is here, else when it is connected
  const { restored, signatures, left } = await serialPending(store, async () => {
    const waiting = await pendingOf(store);
    // mailboxes here have synced what they have: a draft whose original isn't among it comes in as a new message
    const restored = await restoreInto(b, { filters: waitingFilters, drafts: data.drafts }, { final: true });
    const { added: signatures, defaults } = await importSignatures(b, file, data.signatures);
    const pending = mergePending(waiting, restored.left);
    pending.signatureDefaults = await restoreDefaults(b, mergeDefaults(waiting.signatureDefaults, defaults));
    await savePending(store, pending);
    return { restored, signatures, left: mergePending(emptyPending, restored.left) };
  });
  if (restored.drafts) b.server.emit("drafts", { reason: "import" });

  // plan 93: snippets whose id and name aren't here (yours win), within the budget
  const snippets = data.snippets.length ? await importSnippets(store, data.snippets, b.personal.writes) : 0;

  // settings: never secrets; an AI part that's refused (a bad endpoint) is left out, the rest applies
  let settings = false;
  let aiLeftOut = false;
  if (data.settings && typeof data.settings === "object") {
    // saved keys stay bound to the endpoints they serve now: an imported endpoint has to be confirmed before one is sent there
    await pinKeyOrigins(store);
    const before = await readStoredSettings(store);
    const { general, ai, aiLeftOut: leftOut } = settingsFrom(data.settings as Record<string, unknown>, before);
    aiLeftOut = leftOut;
    try {
      await updateSettings(store, { ...general, ai }, undefined, b.personal.writes);
      settings = true;
    } catch (error) {
      if (!(error instanceof SettingsError)) throw error;
      await updateSettings(store, general, undefined, b.personal.writes);
      settings = true;
    }
    const after = await readSettings(store);
    // plan 505: hidden by the file: everything AI hears it as from Settings, and every window
    if (after.hideAi !== before.hideAi) await b.settingsCommands.aiMoved();
    // plan 157: an imported provider is AI coming or going
    b.summaries.settingsChanged(after);
    await b.writing.learner.aiChanged();
    if (after.localMode !== before.localMode || after.errorReports !== before.errorReports || after.language !== before.language) await b.publishPolicy();
    if (after.dockBadge !== before.dockBadge || after.firstScreen !== before.firstScreen || after.notifications !== before.notifications || after.notificationPreview !== before.notificationPreview) await b.attention.refresh();
    // plan 207 (Codex code review #2): What matters comes or goes with an imported provider or its row, and with it the
    // sidebar's and the Dock's one number: fresh counts, never the ones from before the file
    b.today.settingsChanged();
    b.countsChanged();
    // plan 183 (Codex critique #4): agents turned off by the file are cut off now
    if (after.agents.enabled !== before.agents.enabled) await b.agentConnector?.sync();
  }
  return {
    categories: { added, merged: data.categories.length - added },
    filters: { added: restored.filters, existing: restored.existingFilters, skipped, ...(restored.turnedOff.length && { turnedOff: restored.turnedOff }) },
    drafts: restored.drafts,
    snippets,
    signatures,
    pending: { drafts: left.drafts.length, filters: left.filters.length },
    settings,
    ...(aiLeftOut && { aiLeftOut }),
  };
}

function portableSender(ref: string | null | undefined) {
  return ref && isNativeRef(ref) ? "smtp:missing:" + senderEmail(ref) : ref ?? null;
}
