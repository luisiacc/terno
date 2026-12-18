import { senders } from "@terno/client/compose-fields";
import { signaturePreview, type Signature } from "@terno/core";
import { t } from "@terno/i18n";
import { usedFor } from "@terno/client/signature-list";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { AccountMark } from "@terno/ui/components/category-dot";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { cn } from "@terno/ui/lib/utils";
import { ChevronDown, Download, Pencil, Plus, Trash2 } from "@terno/ui/icons";
import { Fragment, useEffect, useRef, useState } from "react";
import { accountLabels } from "~/lib/account-labels";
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

type ImportSource = ReturnType<typeof senders>[number];
type ImportStatus = "busy" | { text: string; error: boolean } | null;
type ImportProps = { status: ImportStatus; onChange: (status: ImportStatus) => void };

/** A shared address keeps its mailbox inside the target, even when its group heading has scrolled away. */
function ImportOption({ source, grouped, onChoose }: { source: ImportSource; grouped: boolean; onChoose: (source: ImportSource) => void }) {
  const via = source.via && t("signatures.import.via", { email: source.via });
  const primary = grouped && !source.sendAs && t("signatures.import.primary");
  const detail = via || primary;
  const action = t("signatures.importFrom", { email: source.email });
  return (
    <DropdownMenuItem
      label={source.email}
      aria-label={detail ? `${action} ${detail}` : action}
      className={cn(
        "h-auto min-h-8 py-1 before:absolute before:inset-y-2 before:w-0.5 before:rounded-full focus:before:bg-primary",
        grouped ? "ps-7 before:start-3.5 before:-translate-x-1/2" : "ps-4 before:start-1.5",
      )}
      onClick={() => onChoose(source)}
      data-testid="settings-signature-import-account"
    >
      <span className="min-w-0 [overflow-wrap:anywhere]">
        <bdi dir="ltr">{source.email}</bdi>
        {via && <span className="block text-xs font-normal text-muted-foreground dark:group-focus/dropdown-menu-item:text-popover-foreground"> {via}</span>}
      </span>
      {primary && <span className="ms-auto shrink-0 text-xs font-normal text-muted-foreground"> {primary}</span>}
    </DropdownMenuItem>
  );
}

/**
 * §2.8: Import from Gmail: one button with one address, a menu with several. What happened is said under it
 * (a snack would sit under Settings).
 */
function ImportButton({ status, onChange }: ImportProps) {
  const all = useApp((s) => s.accounts);
  const gmail = all.filter((a) => a.kind === "gmail");
  const sources = senders(gmail.map((a) => ({ ...a, nativeSenders: [] })));
  const trigger = useRef<HTMLButtonElement>(null);
  const busy = status === "busy";
  if (!sources.length) return null;
  const run = async (account: ImportSource) => {
    onChange("busy");
    try {
      const r = await importSignature({ id: account.id, email: account.email, alias: account.sendAs ?? undefined }, sources.length > 1 ? account.label : t("signatures.import.name"));
      if (r === "none") {
        const text = account.via
          ? t("signatures.import.noneShared", { email: account.email, mailbox: account.via })
          : t("signatures.import.none", { email: account.email });
        return onChange({ text, error: false });
      }
      const notice = r.skipped ? t("signatures.import.skipped", { count: r.skipped }) : t("signatures.import.done");
      // If another editor took the place of the list, leave it alone and report the result on return.
      if (!trigger.current) return onChange({ text: notice, error: false });
      onChange(null);
      openSignatureEditor(r.signature.id, false, notice);
    } catch (error) {
      onChange({ text: [t("signatures.import.failed"), error instanceof Error ? error.message : ""].filter(Boolean).join(" "), error: true });
    }
  };
  const label = t("signatures.import");
  if (sources.length === 1)
    return (
      <Button ref={trigger} variant="ghost" size="sm" className="-mx-2 h-8" loading={busy} title={t("signatures.import.hint")} data-testid="settings-signature-import" onClick={() => void run(sources[0]!)}>
        <Download /> {label}
      </Button>
    );
  const labels = accountLabels(all);
  const grouped = gmail.length > 1 && sources.length > gmail.length;
  const groups = new Map<number, typeof sources>();
  for (const source of sources) {
    const group = groups.get(source.id);
    if (group) group.push(source);
    else groups.set(source.id, [source]);
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={
        <Button
          ref={trigger}
          variant="ghost"
          size="sm"
          className="-mx-2 h-8 aria-expanded:bg-menu-highlight aria-expanded:text-popover-foreground focus-reveal:bg-menu-highlight focus-reveal:text-popover-foreground"
          loading={busy}
          title={t("signatures.import.hint")}
          data-testid="settings-signature-import"
        />
      }>
        <Download /> {label}
        <ChevronDown aria-hidden className="transition-transform duration-fast in-aria-expanded:rotate-180" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label={label} className="w-max min-w-[min(14rem,var(--available-width))] max-w-[min(28rem,var(--available-width))] dark:shadow-popover dark:ring-1 dark:ring-foreground/20">
        {Array.from(groups, ([id, choices], index) => {
          const owner = labels.get(id)!;
          return (
            <Fragment key={id}>
              {grouped && index > 0 && <DropdownMenuSeparator className="my-0.5" />}
              <DropdownMenuGroup className="shrink-0">
                {grouped && (
                  <DropdownMenuLabel className="h-auto min-h-6 gap-2 py-0.5 text-xs font-semibold">
                    <span className="flex w-3 shrink-0 justify-center"><AccountMark color={owner.color} /></span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">{owner.text}</span>
                  </DropdownMenuLabel>
                )}
                {choices.map((source) => <ImportOption key={source.value} source={source} grouped={grouped} onChoose={run} />)}
              </DropdownMenuGroup>
            </Fragment>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function SignatureActions({ hasSignatures, ...props }: ImportProps & { hasSignatures: boolean }) {
  const said = props.status === "busy" ? null : props.status;
  return (
    <>
      <div className="flex flex-wrap gap-x-4 text-foreground">
        <Button variant="ghost" size="sm" className="-mr-2 -ml-3 h-8" data-testid="settings-signature-new" onClick={() => openSignatureEditor(newSignatureId(), true)}>
          <Plus /> {t("signatures.new")}
        </Button>
        <ImportButton {...props} />
      </div>
      {said && (
        <p role={said.error ? "alert" : "status"} className={cn("mt-1.5 [overflow-wrap:anywhere]", said.error ? "text-destructive-ink" : "text-muted-foreground")} data-testid="settings-signature-import-said">
          {said.text}
        </p>
      )}
      {hasSignatures && <p className="mt-1.5">{t("signatures.footer")}</p>}
    </>
  );
}

/** Settings → Signatures: every signature, edited in place (the list gives way to the editor), deleted with Undo. */
export function SignaturesTab() {
  const list = useSignatures((s) => s.list);
  const editor = useSignatureEditor();
  // a new one whose first save failed stays here, to open and save again
  const unsaved = useUnsaved();
  const notStored = Object.entries(unsaved).filter(([id]) => list && !list.some((s) => s.id === id));
  const [status, setStatus] = useState<ImportStatus>(null);
  useEffect(loadSignatures, []);
  if (editor.editing) return <SignatureEditor key={editor.editing} id={editor.editing} fresh={editor.fresh} />;
  return (
    <div data-testid="signatures-tab">
      <SettingsGroup find="signatures.list" title={t("signatures.yours")} footer={<SignatureActions hasSignatures={!!list?.length} status={status} onChange={setStatus} />}>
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
      </SettingsGroup>
    </div>
  );
}
