import { SIGNATURE_HTML_MAX, SIGNATURE_IMAGES_PER, SIGNATURE_TEXT_MAX, signatureImageCid, signatureImageHash, signatureImages, type Signature, type SignatureFields } from "@terno/core";
import { t } from "@terno/i18n";
import { parseHtml, schema, signatureText, SIGNATURE_PICTURE_WIDTH } from "@terno/richtext";
import { Button, GHOST_DANGER_PRESS } from "@terno/ui/components/button";
import { IconButton } from "@terno/ui/components/icon-button";
import { Input } from "@terno/ui/components/input";
import { cn } from "@terno/ui/lib/utils";
import { ChevronLeft, ImagePlus, Trash2 } from "@terno/ui/icons";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useEffect, useId, useRef, useState } from "react";
import {
  beginEdit,
  closeSignatureEditor,
  flushSave,
  keepMine,
  keepSignatureImage,
  loadTheirs,
  prepareSignatureImage,
  queueSave,
  retrySave,
  SignatureImageError,
  signatureImageUrl,
  unsavedContent,
  useSaveStatus,
  useSignatureEditor,
  useSignatures,
} from "~/lib/signatures";
import { removeSignature } from "../settings/signatures-tab";
import { useApp } from "~/state/app";
import { serialize } from "./editor";
import { FormatBar } from "./rich";
import { RichField } from "./rich-field";

/**
 * Plan 351: Settings → Signatures' editor. The composer's editor and format
 * bar on a signature, pictures included (dropped, pasted or added with the
 * button: prepared, kept by their bytes, placed at the caret), autosaved as
 * Snippets' editor is.
 */

const field = "h-8 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent";
/** a picture placed in a signature shows at most this wide (a logo, at twice its pixels for sharp screens) */
const PICTURE_WIDTH = SIGNATURE_PICTURE_WIDTH;

function Status({ id, problem, onTheirs }: { id: string; problem: string | null; onTheirs: () => void }) {
  const status = useSaveStatus((s) => s[id] ?? "idle");
  if (problem) return <p role="alert" className="text-xs text-destructive-ink" data-testid="signature-status">{problem}</p>;
  if (status === "conflict")
    return (
      <div role="alert" className="flex items-center gap-2 text-xs" data-testid="signature-conflict">
        <span className="text-muted-foreground">{t("signatures.conflict")}</span>
        <Button variant="ghost" size="xs" onClick={() => keepMine(id)}>{t("snippets.keepMine")}</Button>
        <Button variant="ghost" size="xs" onClick={onTheirs}>{t("snippets.loadTheirs")}</Button>
      </div>
    );
  if (status === "failed")
    return (
      <div role="alert" className="flex items-center gap-2 text-xs" data-testid="signature-status">
        <span className="text-destructive-ink">{t("snippets.status.failed")}</span>
        <Button variant="ghost" size="xs" onClick={() => retrySave(id)}>{t("snippets.retry")}</Button>
      </div>
    );
  return (
    <p className="text-xs text-muted-foreground" aria-live="polite" data-testid="signature-status" data-status={status}>
      {status === "saving" ? t("snippets.status.saving") : status === "saved" ? t("snippets.status.saved") : ""}
    </p>
  );
}

/** The signature being edited (or a new one, `fresh`, created on its first change). */
export default function SignatureEditor({ id, fresh }: { id: string; fresh: boolean }) {
  const stored = useSignatures((s) => s.list?.find((x) => x.id === id) ?? null);
  // said only where it's so: the first one made is every account's, but an import is its own account's (round 2 #8)
  const everyAccount = useApp((s) => s.accounts.length > 0 && s.accounts.every((a) => a.signatureNew === id && a.signatureReply === id));
  const only = useSignatures((s) => (s.list?.length ?? 0) <= 1) && everyAccount;
  const said = useSignatureEditor((s) => s.said);
  // what the editor started from; "Load theirs" starts it again (a new key remounts the text)
  const [start, setStart] = useState<{ signature: Pick<Signature, "name" | "html" | "text"> | null; n: number }>(() => ({ signature: unsavedContent(id) ?? stored, n: 0 }));
  const initial = start.signature;
  const [name, setName] = useState(initial?.name ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const base = useId();
  const editorKey = `signature:${id}:${start.n}`;
  const latest = useRef(name);
  latest.current = name;

  useState(() => beginEdit(id, stored?.updatedAt ?? null));
  // leaving (back, another tab, Settings closing) saves what's waiting now
  useEffect(() => () => flushSave(id), [id]);
  useEffect(() => {
    if (fresh) nameRef.current?.focus();
    const editor = useSignatureEditor.getState();
    if (editor.editing !== id || !editor.focusImport) return;
    useSignatureEditor.setState({ focusImport: false });
    // Take focus only from the trigger this editor replaced. The user may already be typing in search.
    if (document.activeElement === document.body) nameRef.current?.focus();
  }, [fresh, id]);

  const save = () => {
    const view = viewRef.current;
    // its text names pictures by their alt text, never "[image: image]" (Gemini review)
    const body = view ? { html: serialize(view.state.doc).html, text: signatureText(view.state.doc) } : { html: initial?.html ?? "", text: initial?.text ?? "" };
    const over = body.html.length > SIGNATURE_HTML_MAX || body.text.length > SIGNATURE_TEXT_MAX;
    // too large: said, and still queued: the save that's refused keeps it as unsaved work, never dropped (Codex code review 5)
    setProblem(over ? t("signatures.error.tooLarge") : null);
    const fields: SignatureFields = { name: latest.current.trim().slice(0, 80), html: body.html, text: body.text };
    // a new one with nothing in it isn't one yet
    if (fresh && !stored && !fields.name && !fields.text.trim() && !signatureImages(fields.html).length) return;
    queueSave(id, fields);
  };

  /** Pictures dropped, pasted or chosen: prepared, kept, placed at the caret (at most SIGNATURE_IMAGES_PER in all). */
  const addPictures = async (files: readonly File[], coords: { x: number; y: number } | null = null) => {
    const view = viewRef.current;
    if (!view) return;
    // where it goes: the drop's point, else the caret, as the text is now (Astra review: never over text selected meanwhile)
    let start = view.state.doc;
    let at = (coords && view.posAtCoords({ left: coords.x, top: coords.y })?.pos) ?? view.state.selection.to;
    for (const file of files.filter((f) => f.type.startsWith("image/"))) {
      if (signatureImages(serialize(view.state.doc).html).length >= SIGNATURE_IMAGES_PER) {
        setProblem(t("signatures.picture.tooMany", { max: SIGNATURE_IMAGES_PER }));
        return;
      }
      try {
        const prepared = await prepareSignatureImage(file);
        const hash = await keepSignatureImage(prepared.bytes);
        const natural = prepared.width;
        const node = schema.nodes.image.create({ cid: signatureImageCid(hash), alt: "", width: natural > PICTURE_WIDTH ? PICTURE_WIDTH : null });
        if (viewRef.current !== view) return;
        // the text changed while it was prepared: at the caret now (inserted, never over a selection)
        if (view.state.doc !== start) at = view.state.selection.to;
        const tr = view.state.tr.insert(at, node);
        view.dispatch(tr.setSelection(TextSelection.near(tr.doc.resolve(at + node.nodeSize))).scrollIntoView());
        at += node.nodeSize;
        start = view.state.doc;
        view.focus();
        setProblem(null);
      } catch (error) {
        setProblem(error instanceof SignatureImageError ? error.message : [t("signatures.picture.failed"), error instanceof Error ? error.message : ""].filter(Boolean).join(" "));
      }
    }
  };

  const theirs = async () => {
    const next = await loadTheirs(id);
    if (!next) return closeSignatureEditor();
    setName(next.name);
    setStart((s) => ({ signature: next, n: s.n + 1 }));
  };

  return (
    <div className="min-w-0" data-testid="signature-editor" data-signature-id={id}>
      <div className="mb-3 flex items-center justify-between gap-3">
        <Button variant="ghost" size="sm" className="-ml-2" onClick={() => closeSignatureEditor()} data-testid="signature-back">
          <ChevronLeft /> {t("settings.tab.signatures")}
          <span className="sr-only">, {t("signatures.back")}</span>
        </Button>
        <Status id={id} problem={problem} onTheirs={() => void theirs()} />
      </div>
      <div className="hairline-divide card-group">
        <div className="flex items-center gap-3 px-4 py-1.5">
          <label htmlFor={`${base}-name`} className="w-16 shrink-0 text-sm text-muted-foreground">{t("signatures.name")}</label>
          <Input
            ref={nameRef}
            id={`${base}-name`}
            data-testid="signature-name"
            className={cn(field, "font-medium")}
            value={name}
            maxLength={80}
            placeholder={t("signatures.namePlaceholder")}
            onChange={(e) => {
              setName(e.target.value);
              latest.current = e.target.value;
              save();
            }}
            autoComplete="off"
          />
        </div>
        <div className="flex items-center gap-1 px-2 pt-2">
          <FormatBar draftKey={editorKey} className="min-w-0 flex-1" />
          <IconButton label={t("signatures.addPicture")} onMouseDown={(e) => e.preventDefault()} onClick={() => fileRef.current?.click()} data-testid="signature-add-picture" className="shrink-0 [&_svg]:[--icon-line:var(--icon-line-toolbar)]">
            <ImagePlus />
          </IconButton>
          <input
            ref={fileRef}
            type="file"
            accept="image/png,image/jpeg,image/gif,image/webp"
            hidden
            data-testid="signature-picture-input"
            aria-label={t("signatures.addPicture")}
            onChange={(e) => {
              const files = [...(e.currentTarget.files ?? [])];
              e.currentTarget.value = "";
              void addPictures(files);
            }}
          />
        </div>
        <RichField
          key={editorKey}
          editorKey={editorKey}
          doc={() => parseHtml(initial?.html ?? "")}
          onChange={save}
          viewRef={viewRef}
          label={t("signatures.body")}
          placeholder={t("signatures.bodyPlaceholder")}
          testId="signature-body"
          className="rt-body type-body min-h-32 px-3 py-2.5 outline-none"
          images={{
            url: (cid) => {
              const hash = signatureImageHash(cid);
              return hash ? signatureImageUrl(hash) : null;
            },
            known: (cid) => signatureImageHash(cid) !== null,
            // kept for the session (signatureImageUrl): never revoked with a view
            release: () => {},
          }}
          files={(files, coords) => void addPictures(files, coords)}
        />
      </div>
      {said && <p role="status" className="mt-1.5 px-1 text-xs text-muted-foreground" data-testid="signature-said">{said}</p>}
      {only && stored && <p className="mt-1.5 px-1 text-xs text-muted-foreground" data-testid="signature-first-default">{t("signatures.firstDefault")}</p>}

      <div className="mt-6 flex items-center justify-between">
        {stored ? (
          <Button
            variant="ghost"
            size="sm"
            className={cn("-ml-2 text-muted-foreground hover:text-destructive-ink", GHOST_DANGER_PRESS)}
            data-testid="signature-delete"
            onClick={() => {
              closeSignatureEditor();
              void removeSignature(stored);
            }}
          >
            <Trash2 /> {t("signatures.delete")}
          </Button>
        ) : (
          <span />
        )}
        <Button size="sm" onClick={() => closeSignatureEditor()} data-testid="signature-done">
          {t("snippets.done")}
        </Button>
      </div>
    </div>
  );
}
