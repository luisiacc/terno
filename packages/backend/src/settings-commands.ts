import { senderChoices } from "@terno/core";
import { RpcError, type AppSettings, type SettingsPatch } from "@terno/core/rpc";
import { sameSender, messageOf, PEOPLE_PINNED_MAX, type Account, type AccountPatch, type PeoplePinEdit, type PersonPin } from "@terno/core";
import { L } from "@terno/i18n";
import { accountEdits } from "./sync/kinds/accounts";
import type { BackendCore as Backend } from "./core";
import { editPeoplePins, readGeneral, readSettings, SettingsError, updateSettings, writeSyncedSettings, type General } from "./settings";

/** settings a change of which every window shows at once */
const TOLD = ["sidebarAccountsFolded", "sidebarPinnedAccounts", "uiSounds", "firstScreen", "hideAi", "tips", "calendarEnabled", "addAccountCalendar", "calendarWorkHours", "calendarDefaults"] as const satisfies readonly (keyof SettingsPatch)[];

/**
 * The general settings' writes, one at a time in order, each followed by what it sets off (the workers, the policy, the
 * Dock, the windows): Settings' own change (`update`), and plan 348's values from another device (`applySynced`), which
 * go through the same reactions in remote mode.
 */
/** another device's settings tell the windows once this long after the last of a pull's writes (G14: one event, not one per slice) */
const SYNCED_EVENT_MS = 30;

export class SettingsCommands {
  private chain: Promise<unknown> = Promise.resolve();
  private told: ReturnType<typeof setTimeout> | null = null;

  constructor(private readonly b: Backend) {}

  /** runs `work` after every settings write queued before it */
  queue<T>(work: () => Promise<T>): Promise<T> {
    const mine = this.chain.then(work);
    this.chain = mine.then(
      () => {},
      () => {},
    );
    return mine;
  }

  /** every write queued so far has finished */
  idle(): Promise<void> {
    return this.chain.then(() => {});
  }

  /** Settings' own change: a patch, recorded for the account's other devices while this Mac syncs */
  update(patch: SettingsPatch): Promise<AppSettings> {
    return this.queue(async () => {
      try {
        // i18n-ignore: a caller's bug: only a local build offers this
        if (patch.devAi && !this.b.options.devAi) throw new RpcError("BAD_REQUEST", "Dev mode is only for a local build");
        const was = await readSettings(this.b.store);
        const next = await updateSettings(this.b.store, patch, this.b.now(), this.b.personal.writes);
        await this.reacted(was, next, patch);
        // plan 443: the sidebar's Accounts as one window changes them, every window shows; plan 501: so do click sounds and
        // the screen Terno opens on (setup is up in every window), and the calendar's hours and defaults
        if (TOLD.some((k) => patch[k] !== undefined)) this.tellWindows();
        return next;
      } catch (error) {
        if (error instanceof SettingsError) throw new RpcError("BAD_REQUEST", messageOf(error));
        throw error;
      }
    });
  }

  /** Plan 456: one person pinned to People's top or not, among the settings' writes; every window hears it */
  pinPerson(pin: PersonPin, on: boolean, at?: number): Promise<PeoplePinEdit> {
    return this.queue(async () => {
      const r = await editPeoplePins(this.b.store, pin, on, at, this.b.personal.writes);
      if (r === "full") throw new RpcError("BAD_REQUEST", L("people.pinsFull", { max: PEOPLE_PINNED_MAX }));
      if (r.changed) this.tellWindows();
      return r;
    });
  }

  /**
   * Plan 348: values another device set, written whole (remote mode; `write`: the write of the stored settings, custom
   * themes with them), then the same reactions; the windows hear them once a pull's writes are done (plan 348's code
   * review, G14: a slice's settings come in one call, and a pull's slices in one event)
   */
  applySynced(values: Partial<General>, write: () => Promise<void> = () => writeSyncedSettings(this.b.store, values)): Promise<void> {
    return this.queue(async () => {
      const was = await readSettings(this.b.store);
      await write();
      const next = await readSettings(this.b.store);
      // what the reactions read of a patch: which parts changed, and categorization's values
      await this.reacted(was, next, values as SettingsPatch);
      this.tellWindows();
    });
  }

  private tellWindows(): void {
    if (this.told) clearTimeout(this.told);
    this.told = setTimeout(() => {
      this.told = null;
      void readSettings(this.b.store).then((s) => this.b.server.emit("settings", s, { origins: ["renderer", "dev"] }), () => {});
    }, SYNCED_EVENT_MS);
    // never keeps a quitting process alive
    (this.told as { unref?: () => void }).unref?.();
  }

  /** Dev mode's switch, or AI hidden or shown (plan 505): what's in flight ends, then every AI job and window hears it. */
  private async aiSwitched(): Promise<void> {
    this.b.aiService.devAiChanged();
    await this.b.aiReachChanged();
  }

  /** Plan 505: AI hidden by an import, which writes its settings itself */
  async aiMoved(): Promise<void> {
    await this.aiSwitched();
    this.tellWindows();
  }

  private async reacted(was: AppSettings, next: AppSettings, patch: SettingsPatch): Promise<void> {
    const b = this.b;
    if (next.devAi !== was.devAi || next.hideAi !== was.hideAi) await this.aiSwitched();
    b.aiAssist.settingsChanged(patch);
    // plan 325: on again, what waited while it was off is checked against the model of now
    if (patch.autoCategorize !== undefined && patch.autoCategorize !== "off") void b.categorizer.recheck(null);
    if (patch.ai && (patch.ai.provider !== undefined || patch.ai.model !== undefined || patch.ai.baseURL !== undefined || patch.ai.preset !== undefined)) b.aiService.configChanged();
    // plan 132: turned off, nothing further goes; a change may unblock what was paused
    if (patch.ai || patch.summaries) b.summaries.settingsChanged(next);
    if (patch.ai) void b.writing.learner.aiChanged();
    if (patch.ask) b.ask.settingsChanged(next.ask.enabled);
    if (patch.ai || patch.replies) b.replies.settingsChanged();
    if (patch.ai || patch.today) b.today.settingsChanged();
    if (patch.ai || patch.followups) b.followups.settingsChanged(next);
    if (patch.ai || patch.dated) {
      b.dated.settingsChanged(next);
      // plan 249: the words' worker resumes or stops with the reader and AI
      void b.words.settingsChanged(next);
    }
    if (next.localMode !== was.localMode || next.errorReports !== was.errorReports || next.language !== was.language) await b.publishPolicy();
    // plan 22: website icons turned off: nothing in flight lands, windows forget them
    if (next.senderIcons !== was.senderIcons) b.icons.invalidate();
    // plan 328: Photos from Contacts turned off: they go at once, and an enable still waiting on macOS commits nothing
    if (patch.contactPhotos === false) b.photos.disable();
    // plan 540: a phone alone registers for mail push only; its mailboxes are let go before it is
    if (next.phoneMailPush !== was.phoneMailPush) {
      await b.devices.mailPushChanged();
      b.mailWatches?.changed(true);
    }
    // plan 41: the badge follows at once; notifications turned off drop what was pending; plan 207: so does its number
    if (next.dockBadge !== was.dockBadge || next.firstScreen !== was.firstScreen || next.hideAi !== was.hideAi || next.notifications !== was.notifications || next.notificationPreview !== was.notificationPreview) await b.noticesChanged();
    // plan 475: Calendar on makes the Terno calendars; either way the windows hear of it
    if (next.calendarEnabled !== was.calendarEnabled) {
      await b.calendar.settingsChanged();
      // stage 5: the Terno calendar's records start or stop syncing with it (off: suspended, never dropped)
      void b.devices.calendarChanged().catch(() => {});
    }
    // plan 183: the socket opens or closes with the switch (off cuts every agent)
    if (next.agents.enabled !== was.agents.enabled) await b.agentConnector?.sync();
    // plan 101: a wider General window: the accounts that follow it download their older mail
    if (next.syncWindowDays > was.syncWindowDays) {
      for (const account of await b.store.accounts.list()) if (account.syncWindowDays === null) await b.widenWindow(account.id, was.syncWindowDays, next.syncWindowDays);
      await b.emitAccounts();
    }
  }
}

/**
 * Settings → Accounts: one account's change and what it sets off. The person's own is recorded for the account's other
 * devices (plan 348's `acct`, by the account's address) in the same unit; another device's (`remote`) isn't. Null: gone.
 */
export async function updateAccountSettings(b: Backend, id: number, patch: AccountPatch, o: { remote?: boolean } = {}): Promise<Account | null> {
  const store = b.store;
  const current = await store.accounts.get(id);
  if (!current) return null;
  // plan 351: a default names a signature there is (one deleted meanwhile resolves to none anyway). Another device's may
  // name one that hasn't arrived yet: kept, it resolves to none until it does
  if (!o.remote) for (const sig of [patch.signatureNew, patch.signatureReply, patch.aliasSignature?.id]) if (sig !== undefined && !(await b.signatures.exists(sig))) throw new RpcError("BAD_REQUEST", L("signatures.error.gone"));
  if (patch.defaultSender && !sameSender(current.email, patch.defaultSender) && !senderChoices(current).some((a) => sameSender(a.ref, patch.defaultSender))) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
  if (patch.aliasSignature && !senderChoices(current).some((a) => sameSender(a.ref, patch.aliasSignature?.email))) throw new RpcError("BAD_REQUEST", L("errors.gmail.sendAs"));
  const before = patch.syncWindowDays !== undefined ? current : null;
  const change = o.remote ? null : await b.personal.writes.change(accountEdits(current, patch));
  // plan 211: a switch turned off records when (the store keeps the first moment while it stays off)
  const account = await store.accounts.update(id, patch.ai === false || patch.feed === false ? { ...patch, offAt: b.now() } : patch, change);
  if (!account) return null;
  b.personal.writes.written(change);
  // plan 211: the workers hear of its switches first: what's in flight on it stops before anything else happens
  if (patch.ai !== undefined || patch.feed !== undefined) b.gate.put(account);
  // plan 101: a wider effective window downloads the older mail (an override, or one removed for a wider General)
  let result = account;
  if (before) {
    const general = (await readGeneral(store)).syncWindowDays;
    await b.widenWindow(id, before.syncWindowDays ?? general, account.syncWindowDays ?? general);
    // the account as it is now, its request included (Codex review: the reply mustn't hide the pill)
    result = (await store.accounts.get(id)) ?? account;
  }
  await b.emitAccounts();
  // plans 86, 238: what the Inbox shows changed (lists reload, the counts and the Dock follow)
  if (patch.separateTabs !== undefined || patch.unified !== undefined) b.notifyChanged([]);
  if (patch.followups === false) b.followups.accountOff(id);
  // plan 211: its own switch back on: what you sent from it is checked, if it never was
  if (patch.followups === true) void b.followups.checkAccounts([id]);
  return result;
}
