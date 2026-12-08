// Plan 320 §4.7 item 6: Outlook's hidden join messages, in a hidden folder with a reserved name (`isHidden` is settable
// only at creation: learn.microsoft.com/graph/api/user-post-mailfolders). Clients don't show hidden folders and Terno's
// sync never lists them (no `includeHiddenFolders`). The message is the same MIME as everywhere, created in the folder as
// drafts are (base64 MIME as text/plain) and read back as MIME (`$value`); `permanentDelete` takes it out for good.
// No Node APIs.
import { readJoinMessage } from "@terno/core";
import { L } from "@terno/i18n";
import { isRecord, type Call } from "./graph-shared";
import { graphMimeBody } from "./outgoing-wire";
import { ProviderError, type JoinMailbox, type JoinPointer } from "./types";

/** the folder's reserved name: made once, used only while it's hidden (a folder of the person's own never is one) */
export const JOIN_FOLDER = "terno-join-v1";
/** a sweep's page: one join leaves two messages at most */
const SWEEP_PAGE = 10;
/** a created message's answer is the message with its (short) body */
const CREATED_BYTES = 262_144;
const SMALL_BYTES = 65_536;
const ID_MAX = 1024;

const enc = encodeURIComponent;
const invalid = () => new ProviderError(L("errors.outlook.invalidResponse"), true);
const id = (v: unknown): v is string => typeof v === "string" && v.length > 0 && v.length <= ID_MAX;

export interface GraphJoinDeps {
  /** the account's own address (the whole envelope's) */
  email: string;
  /** one Graph request (graph-api.ts's transport); throws GraphApiError for an answer that isn't 2xx */
  api(target: string, call?: Call): Promise<unknown>;
  /** a message's source (`$value`), bounded as incoming mail is; null: Graph no longer has it */
  raw(messageId: string, signal: AbortSignal): Promise<Uint8Array | null>;
  /** the status Graph refused this very request with (GraphApiError's), if it did */
  refusal(error: unknown): { status: number; codes: readonly string[] } | undefined;
}

export function createGraphJoinMailbox(d: GraphJoinDeps): JoinMailbox {
  /** the hidden folder's id, once found or made (folder ids never change) */
  let folder: string | null = null;
  const call = (signal: AbortSignal, more: Call = {}): Call => ({ signal, preparation: signal, admission: "background", limit: SMALL_BYTES, ...more });
  const own = (ptr: JoinPointer) => {
    if (ptr.kind !== "graph" || !id(ptr.id)) throw new ProviderError(L("errors.outlook.invalidResponse"), false);
    return ptr.id;
  };
  const gone = (error: unknown) => d.refusal(error)?.status === 404;

  /** the reserved folder as Graph lists it with the hidden ones: its id when it's hidden, null when it isn't, undefined when there's none */
  async function lookUp(signal: AbortSignal): Promise<string | null | undefined> {
    const q = new URLSearchParams({ includeHiddenFolders: "true", $filter: `displayName eq '${JOIN_FOLDER}'`, $select: "id,displayName,isHidden" });
    const page = await d.api(`/me/mailFolders?${q}`, call(signal));
    if (!isRecord(page) || !Array.isArray(page.value)) throw invalid();
    const found = page.value.find((f) => isRecord(f) && typeof f.displayName === "string" && f.displayName.toLowerCase() === JOIN_FOLDER);
    if (!found) return undefined;
    if (!isRecord(found) || !id(found.id)) throw invalid();
    return found.isHidden === true ? (folder = found.id) : null;
  }

  /** the hidden folder; `make`: created when there's none. null: the name is taken by a folder that isn't hidden */
  async function hidden(signal: AbortSignal, make: boolean): Promise<string | null> {
    if (folder) return folder;
    if (!make) return (await lookUp(signal)) ?? null;
    try {
      const made = await d.api("/me/mailFolders", call(signal, { method: "POST", body: JSON.stringify({ displayName: JOIN_FOLDER, isHidden: true }) }));
      if (!isRecord(made) || !id(made.id)) throw invalid();
      return (folder = made.id);
    } catch (error) {
      // the name is there already (made before, by another device, or someone's own): used only if it's hidden
      if (d.refusal(error)?.status !== 409) throw error;
      return (await lookUp(signal)) ?? null;
    }
  }

  /** the message's bytes while it sits in the hidden folder; null otherwise */
  async function read(messageId: string, signal: AbortSignal): Promise<Uint8Array | null> {
    const place = await hidden(signal, false);
    if (!place) return null;
    const target = `/me/messages/${enc(messageId)}?$select=id,parentFolderId`;
    let m: unknown;
    try { m = await d.api(target, call(signal)); }
    catch (error) {
      if (gone(error)) return null;
      throw error;
    }
    if (!isRecord(m) || m.id !== messageId) throw invalid();
    if (m.parentFolderId !== place) return null;
    return d.raw(messageId, signal);
  }

  /** for good, and only a join message in the hidden folder: a pointer that names someone's mail never deletes it */
  async function remove(messageId: string, signal: AbortSignal): Promise<void> {
    const raw = await read(messageId, signal);
    if (!raw || !readJoinMessage(raw, d.email)) return;
    try { await d.api(`/me/messages/${enc(messageId)}/permanentDelete`, call(signal, { method: "POST", empty: true })); }
    catch (error) { if (!gone(error)) throw error; }
  }

  return {
    async write(raw, kept, signal) {
      const place = await hidden(signal, true);
      if (!place) return null;
      const created = await d.api(`/me/mailFolders/${enc(place)}/messages`, call(signal, { method: "POST", body: await graphMimeBody(raw), contentType: "text/plain", limit: CREATED_BYTES }));
      if (!isRecord(created) || !id(created.id)) throw invalid();
      const ptr: JoinPointer = { kind: "graph", id: created.id };
      await kept(ptr);
      return ptr;
    },

    // one step: where it was written is where it stays
    async hide() {},

    read: (ptr, signal) => read(own(ptr), signal),

    remove: (ptr, signal) => remove(own(ptr), signal),

    /** when the newest message in the hidden folder arrived (null: none, or no folder): a join written by another device */
    async newest(signal) {
      const place = await hidden(signal, false);
      if (!place) return null;
      const q = new URLSearchParams({ $orderby: "receivedDateTime desc", $top: "1", $select: "id,receivedDateTime" });
      const page = await d.api(`/me/mailFolders/${enc(place)}/messages?${q}`, call(signal));
      if (!isRecord(page) || !Array.isArray(page.value)) throw invalid();
      const m = page.value[0];
      if (!isRecord(m)) return null;
      const at = typeof m.receivedDateTime === "string" ? Date.parse(m.receivedDateTime) : NaN;
      return Number.isFinite(at) ? at : null;
    },

    async sweep(before, signal) {
      const place = await hidden(signal, false);
      if (!place) return;
      const q = new URLSearchParams({ $filter: `receivedDateTime lt ${new Date(before).toISOString()}`, $top: String(SWEEP_PAGE), $select: "id" });
      const page = await d.api(`/me/mailFolders/${enc(place)}/messages?${q}`, call(signal));
      if (!isRecord(page) || !Array.isArray(page.value)) throw invalid();
      for (const m of page.value) {
        signal.throwIfAborted();
        if (!isRecord(m) || !id(m.id)) throw invalid();
        await remove(m.id, signal);
      }
    },
  };
}
