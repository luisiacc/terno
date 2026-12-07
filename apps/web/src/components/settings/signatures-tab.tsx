import { signaturePreview, type Account, type Signature } from "@terno/core";
import { formatList, t } from "@terno/i18n";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { cn } from "@terno/ui/lib/utils";
import { ChevronDown, Download, Pencil, Plus, Trash2 } from "@terno/ui/icons";
import { useEffect, useState } from "react";
import { undoNow } from "~/lib/snack";
import { deleteSignature, importSignature, loadSignatures, newSignatureId, openSignatureEditor, useSignatureEditor, useSignatures, useUnsaved } from "~/lib/signatures";
import { useApp } from "~/state/app";
import { SettingsGroup } from "./parts";
import SignatureEditor from "../composer/signature-editor";

/** Deletes it now; the list then offers its Undo where it was. */
export async function removeSignature(signature: Signature): Promise<void> {
  const undo = await deleteSignature(signature);
  if (undo) useSignatureEditor.setState({ deleted: { id: signature.id, name: signature.name || t("signatures.untitled"), undo } });
}

/** Where a signature is used ("New messages and replies · ana@work.com"), or null. */
function usedFor(s: Signature, accounts: readonly Account[]): string | null {
  const both = accounts.filter((a) => a.signatureNew === s.id && a.signatureReply === s.id).map((a) => a.email);
  const onlyNew = accounts.filter((a) => a.signatureNew === s.id && a.signatureReply !== s.id).map((a) => a.email);
  const onlyReply = accounts.filter((a) => a.signatureReply === s.id && a.signatureNew !== s.id).map((a) => a.email);
  const parts = [
    both.length ? t("signatures.usedFor.both", { accounts: formatList(both) }) : null,
    onlyNew.length ? t("signatures.usedFor.new", { accounts: formatList(onlyNew) }) : null,
    onlyReply.length ? t("signatures.usedFor.reply", { accounts: formatList(onlyReply) }) : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

function SignatureRow({ signature }: { signature: Signature }) {
  const accounts = useApp((s) => s.accounts);
  const name = signature.name || t("signatures.untitled");
  const preview = signaturePreview(signature);
  const used = usedFor(signature, accounts);
  return (
    <div className="flex min-h-11 items-center gap-3 py-2" data-testid="settings-signature" data-signature-id={signature.id}>
      {/* a click anywhere on the row edits it; the keyboard has the Edit button */}
      <div className="min-w-0 flex-1 cursor-default" onClick={() => openSignatureEditor(signature.id)}>
        <p className={signature.name ? "truncate text-sm font-medium" : "truncate text-sm font-medium text-muted-foreground"}>{name}</p>
        {preview && <p className="truncate text-xs text-muted-foreground">{preview}</p>}
        {used && <p className="truncate text-xs text-muted-foreground" data-testid="settings-signature-used">{used}</p>}
      </div>
      <Button variant="ghost" size="icon-sm" aria-label={t("signatures.edit", { name })} data-testid="settings-signature-edit" onClick={() => openSignatureEditor(signature.id)}>
        <Pencil />
      </Button>
      <Button variant="ghost" size="icon-sm" className={cn("text-muted-foreground hover:text-destructive-ink", GHOST_DANGER_PRESS)} aria-label={t("signatures.deleteNamed", { name })} data-testid="settings-signature-delete" onClick={() => void removeSignature(signature)}>
        <Trash2 />
      </Button>
    </div>
  );
}

/**
 * §2.8: Import from Gmail: one button with one Gmail account, a menu with several. What happened is said under it
 * (a snack would sit under Settings).
 */
function ImportButton({ onSaid }: { onSaid: (said: { text: string; error: boolean } | null) => void }) {
  const all = useApp((s) => s.accounts);
  const accounts = all.filter((a) => a.kind === "gmail");
  const [busy, setBusy] = useState(false);
  if (!accounts.length) return null;
  const run = async (account: Account) => {
    setBusy(true);
    onSaid(null);
    try {
      const r = await importSignature(account, accounts.length > 1 ? account.email : t("signatures.import.name"));
      if (r === "none") return onSaid({ text: t("signatures.import.none"), error: false });
      // the editor opens on it; what couldn't come is said there
      useSignatureEditor.setState({ said: r.skipped ? t("signatures.import.skipped", { count: r.skipped }) : t("signatures.import.done") });
      openSignatureEditor(r.signature.id);
    } catch (error) {
      onSaid({ text: [t("signatures.import.failed"), error instanceof Error ? error.message : ""].filter(Boolean).join(" "), error: true });
    } finally {
      setBusy(false);
    }
  };
  const label = t("signatures.import");
  if (accounts.length === 1)
    return (
      <Button variant="ghost" size="sm" className="-mx-2" aria-busy={busy} disabled={busy} title={t("signatures.import.hint")} data-testid="settings-signature-import" onClick={() => void run(accounts[0]!)}>
        <Download /> {label}
      </Button>
    );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button variant="ghost" size="sm" className="-mx-2" aria-busy={busy} disabled={busy} title={t("signatures.import.hint")} data-testid="settings-signature-import" />}>
        <Download /> {label}
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-56">
        {accounts.map((a) => (
          <DropdownMenuItem key={a.id} onClick={() => void run(a)} data-testid="settings-signature-import-account">
            {t("signatures.importFrom", { email: a.email })}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Settings → Signatures: every signature, edited in place (the list gives way to the editor), deleted with Undo. */
export function SignaturesTab() {
  const list = useSignatures((s) => s.list);
  const editor = useSignatureEditor();
  // a new one whose first save failed stays here, to open and save again
  const unsaved = useUnsaved();
  const notStored = Object.entries(unsaved).filter(([id]) => list && !list.some((s) => s.id === id));
  const [said, setSaid] = useState<{ text: string; error: boolean } | null>(null);
  useEffect(loadSignatures, []);
  if (editor.editing) return <SignatureEditor key={editor.editing} id={editor.editing} fresh={editor.fresh} />;
  return (
    <div data-testid="signatures-tab">
      <SettingsGroup find="signatures.list" title={t("signatures.yours")} footer={list?.length ? t("signatures.footer") : undefined}>
        {list?.map((s) => <SignatureRow key={s.id} signature={s} />)}
        {notStored.map(([id, f]) => (
          <div key={id} className="flex min-h-11 items-center gap-3 py-2" data-testid="settings-signature-unsaved">
            <p className="min-w-0 flex-1 truncate text-sm font-medium">
              {f.name || t("signatures.untitled")} <span className="font-normal text-destructive-ink">· {t("snippets.status.failed")}</span>
            </p>
            <Button variant="ghost" size="icon-sm" aria-label={t("signatures.edit", { name: f.name || t("signatures.untitled") })} onClick={() => openSignatureEditor(id, true)}>
              <Pencil />
            </Button>
          </div>
        ))}
        {editor.deleted && !list?.some((s) => s.id === editor.deleted!.id) && (
          <div className="flex min-h-11 items-center gap-3 py-2" data-testid="settings-signature-deleted">
            <p role="status" className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{t("signatures.deleted", { name: editor.deleted.name })}</p>
            <Button
              variant="ghost"
              size="sm"
              data-testid="settings-signature-undo"
              onClick={() => {
                const { undo } = editor.deleted!;
                useSignatureEditor.setState({ deleted: null });
                undoNow(undo);
              }}
            >
              {t("common.undo")}
            </Button>
          </div>
        )}
        {list?.length === 0 && !editor.deleted && !notStored.length && <p className="py-3 text-sm text-muted-foreground" data-testid="signatures-empty">{t("signatures.empty")}</p>}
        <div className="flex flex-wrap gap-x-4 py-1.5">
          <Button variant="ghost" size="sm" className="-mx-2" data-testid="settings-signature-new" onClick={() => openSignatureEditor(newSignatureId(), true)}>
            <Plus /> {t("signatures.new")}
          </Button>
          <ImportButton onSaid={setSaid} />
        </div>
        {said && (
          <p role={said.error ? "alert" : "status"} className={cn("pb-2 text-xs", said.error ? "text-destructive-ink" : "text-muted-foreground")} data-testid="settings-signature-import-said">
            {said.text}
          </p>
        )}
      </SettingsGroup>
    </div>
  );
}
