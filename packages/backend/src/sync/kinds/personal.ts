import type { Account, Space } from "@terno/core";
import type { SyncChange, SyncRecord } from "@terno/store";
import type { BackendCore } from "../../core";
import type { SyncedWords } from "../../preferences";
import { readSpaces, writeSyncedFavorites, writeSyncedSettings } from "../../settings";
import { updateAccountSettings } from "../../settings-commands";
import { IMAGES_KEY, readImages, readSignatures, SIGNATURES_KEY } from "../../signatures";
import { listSnippets, readList, SNIPPETS_KEY, writeSyncedSnippets } from "../../snippets";
import { PREFS_KEY, readPrefs } from "../../writing";
import type { KindAdapter } from "../kinds";
import { ACCT_KIND, accountKinds, applyAccountRecords, writingEdits } from "./accounts";
import { SyncRecorder, type RecordEdit } from "./recorder";
import { appEdits, FAV_KIND, favKey, InvalidRecord, parseJson, refusedAsInvalid, SET_KIND, settingsKinds, SETTINGS_FAMILY, type SyncedSpace } from "./settings";
import { signatureEdits, signatureImageEdits, signatureKinds } from "./signatures";
import { snippetEdits, snippetKind } from "./snippets";

export const WORDS_KIND = "words";
const WORDS_KEY = "words";

/** what plan 348's kinds act through: the backend's own commands */
type Core = Pick<BackendCore, "store" | "devices" | "settingsCommands" | "writeFavorites" | "writeSpaces" | "words" | "writing" | "signatures" | "log">;

/**
 * Plan 348: the person's settings and choices on every device (the `settings` family): the general settings, custom
 * themes, favourites, each account's settings, the writing preferences, What matters in your words, snippets and plan
 * 351's signatures with their pictures. Local
 * commands record their changes through `writes` (in their own transaction); pulled records apply through the same
 * commands in remote mode (`adapters`).
 */
export class PersonalSync {
  /** the recorder every settings write of the person's own goes through */
  readonly writes: SyncRecorder;

  constructor(private readonly b: Core) {
    this.writes = new SyncRecorder(
      () => b.devices.records(),
      (key, before, after) => this.editsOf(key, before, after),
      { wanted: () => b.devices.notesUnrecorded(), note: (edits) => b.devices.unrecorded(edits) },
    );
  }

  private async accounts(): Promise<Account[]> {
    return this.b.store.accounts.list();
  }

  private async mirrored(kind: string, key: string): Promise<SyncRecord | null> {
    return (await this.b.devices.records()?.current(kind, key)) ?? null;
  }

  /** what a write of one settings key changes, as records */
  private async editsOf(key: string, before: unknown, after: unknown): Promise<readonly RecordEdit[]> {
    if (key === "app") return appEdits({ accounts: () => this.accounts(), mirrored: (k, s) => this.mirrored(k, s) }, before, after);
    if (key === SNIPPETS_KEY) return snippetEdits(readList(before), readList(after));
    if (key === SIGNATURES_KEY) return signatureEdits({ image: (h) => this.b.signatures.image(h), mirrored: (k, s) => this.mirrored(k, s) }, readSignatures(before), readSignatures(after));
    if (key === IMAGES_KEY) return signatureImageEdits({ mirrored: (k, s) => this.mirrored(k, s) }, readImages(before), readImages(after));
    if (key === PREFS_KEY) return writingEdits(await this.accounts(), before, after);
    return [];
  }

  /** the words' records write, for `WhatMattersWords` */
  wordsChange(words: SyncedWords): Promise<SyncChange | null> {
    return this.writes.change([{ kind: WORDS_KIND, key: WORDS_KEY, value: words }]);
  }

  adapters(): KindAdapter[] {
    const b = this.b;
    const words: KindAdapter = {
      kind: WORDS_KIND,
      family: SETTINGS_FAMILY,
      applyRemote: async (c) => {
        if (c.deleted || c.key !== WORDS_KEY) return;
        // checked here: words that don't read are an invalid record, never a storage failure that stalls the pull (A13)
        const w = parseJson(c.value);
        if (!w || typeof w !== "object" || typeof (w as { text?: unknown }).text !== "string") throw new InvalidRecord();
        await refusedAsInvalid(() => b.words.applySynced(w));
      },
      // a restore takes off words the account had that this Mac hadn't
      cleared: async () => ({ value: { text: "", rules: [], notes: [], compiledWith: null, savedAt: null } }),
      localValues: async (after) => {
        if (after !== null) return [];
        const { revision: _r, ...w } = await b.words.record();
        return w.text.trim() ? [{ key: WORDS_KEY, value: JSON.stringify(w) }] : [];
      },
    };
    return [
      ...settingsKinds({
        store: b.store,
        accounts: () => this.accounts(),
        mirrored: (k, s) => this.mirrored(k, s),
        applySynced: (values, themes) => b.settingsCommands.applySynced(values, () => writeSyncedSettings(b.store, values, themes)),
        applySpaces: async (spaces) => void (await b.writeSpaces(async () => this.replaceSpaces(spaces))),
        applyFavorites: async (byAccount) => void (await b.writeFavorites(() => writeSyncedFavorites(b.store, byAccount))),
      }),
      ...accountKinds({
        accounts: () => this.accounts(),
        writingPrefs: () => readPrefs(b.store),
        mirrored: (k, s) => this.mirrored(k, s),
        applyAccount: async (id, patch) => void (await updateAccountSettings(b as BackendCore, id, patch, { remote: true })),
        applyAccountWriting: (accountId, prefs) => b.writing.applySyncedPrefs({ accountId, prefs }),
        applyWritingGlobal: (global) => b.writing.applySyncedPrefs({ global }),
      }),
      snippetKind({ snippets: () => listSnippets(b.store), applySnippets: (changes) => writeSyncedSnippets(b.store, changes) }),
      ...signatureKinds({
        signatures: () => b.signatures.list(),
        applySignatures: (changes) => b.signatures.applySynced(changes),
        namedImages: () => b.signatures.namedSignatureImages(),
        hasImage: async (hash) => (await b.signatures.image(hash)) !== null,
        putImage: (hash, img) => b.signatures.putSyncedImage(hash, img),
      }),
      words,
    ];
  }

  /** the spaces as another device has them, on this Mac's accounts, whole (remote mode) */
  private async replaceSpaces(spaces: Space[]): Promise<{ spaces: Space[] }> {
    await this.b.settingsCommands.applySynced({ spaces });
    return { spaces: await readSpaces(this.b.store) };
  }

  /**
   * Plan 348 §1: a mail account added here takes what the Terno account's other devices set for it: its settings and
   * writing preferences (by address; what they set nothing for, this Mac's own goes up, A12), its favourites (by address
   * and kind), and its place in the spaces that name it. The account as it is after (G12: what a handler answers).
   */
  async accountAdded(account: Account): Promise<Account> {
    const engine = this.b.devices.records();
    if (!engine) return account;
    const adapters = new Map(this.adapters().map((a) => [a.kind, a]));
    const apply = async (r: SyncRecord) => {
      try {
        await adapters.get(r.kind)?.applyRemote({ kind: r.kind, key: r.key, value: r.value, deleted: r.deleted, hlc: r.hlc, holds: r.holds, anchors: r.anchors }, { remote: true, acct: "", now: Date.now() });
      } catch (error) {
        if (!(error instanceof InvalidRecord)) throw error;
        this.b.log("warn", `records sync: a ${r.kind} record couldn't be applied`, error.name);
      }
    };
    await applyAccountRecords({ mirrored: (k, s) => this.mirrored(k, s), writingPrefs: () => readPrefs(this.b.store) }, account, apply, (key, value) => engine.writeLocal(ACCT_KIND, key, { value }));
    const fav = await this.mirrored(FAV_KIND, favKey(account));
    if (fav) await apply(fav);
    const spaces = await this.mirrored(SET_KIND, "spaces");
    const synced = spaces && !spaces.deleted ? (parseJson(spaces.value) as SyncedSpace[] | null) : null;
    if (Array.isArray(synced) && synced.some((s) => Array.isArray(s.accounts) && s.accounts.includes(account.email.trim().toLowerCase()))) await apply(spaces!);
    for (const a of adapters.values()) await a.flush?.();
    return (await this.b.store.accounts.get(account.id)) ?? account;
  }
}
