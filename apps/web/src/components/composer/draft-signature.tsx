import { draftSignatureSchema, SIGNATURE_IMAGES_PER, signatureImageHash, signatureImages } from "@terno/core";
import { t } from "@terno/i18n";
import { parseHtml, signatureText } from "@terno/richtext";
import { Button } from "@terno/ui/components/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@terno/ui/components/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@terno/ui/components/tooltip";
import { cn } from "@terno/ui/lib/utils";
import { ChevronDown, Signature as SignatureIcon } from "@terno/ui/icons";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useEffect, useRef, useState } from "react";
import { draftEditsHeld, editDraft, useDrafts, type LocalDraft } from "~/lib/drafts";
import { openSettings } from "~/lib/settings-place";
import { chooseSignature, resolveSignature, signatureImageUrl, signaturePicked, startSignatureFrom, useSignatures, type ResolvedSignature } from "~/lib/signatures";
import { getApp, useApp } from "~/state/app";
import { controllerFor, registerSignatureFocus, setFormatTarget } from "./controller";
import { serialize } from "./editor";
import { RichField } from "./rich-field";

/**
 * Plan 351 §2.5: a draft's signature in its composer, as it will be sent,
 * under the text and its files: its own small editor (the text stays the
 * text: AI, snippets and checks never see it). The first change makes it
 * this message's own copy; the Signature button picks another, or none.
 */

/** The draft's signature now (its choice, else its account's default), following Settings and its From. */
export function useDraftSignature(d: Pick<LocalDraft, "signature" | "accountId" | "mode">): ResolvedSignature | null {
  const accounts = useApp((s) => s.accounts);
  const list = useSignatures((s) => s.list);
  return resolveSignature(d, accounts, list);
}

const signatureKey = (draftKey: string) => `${draftKey}#signature`;

/**
 * What the editor starts from: it is made again when the signature comes from somewhere else (picked, the From,
 * Settings, Use saved version), never when the user's own typing made it the draft's copy.
 */
function useEpoch(sig: ResolvedSignature | null): number {
  const source = sig ? (sig.edited ? "edited" : `${sig.id}\u0000${sig.html}`) : "none";
  const [seen, setSeen] = useState({ source, epoch: 0 });
  // state derived during render (React's pattern for it): the next render has it
  if (seen.source !== source) {
    const next = { source, epoch: source === "edited" ? seen.epoch : seen.epoch + 1 };
    setSeen(next);
    return next.epoch;
  }
  return seen.epoch;
}

export function DraftSignature({ d, className }: { d: LocalDraft; className?: string }) {
  const sig = useDraftSignature(d);
  const epoch = useEpoch(sig);
  const list = useSignatures((s) => s.list);
  if (!sig) return null;
  const name = (sig.id && list?.find((s) => s.id === sig.id)?.name) || t("compose.signature");
  return (
    <div className={cn("group/sig relative", className)}>
      <SignatureField key={`${d.key}:${epoch}`} draftKey={d.key} sig={sig} />
      <SignatureChooser d={d} name={name} />
    </div>
  );
}

function SignatureField({ draftKey, sig }: { draftKey: string; sig: ResolvedSignature }) {
  const viewRef = useRef<EditorView | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const editorKey = signatureKey(draftKey);
  const canMutate = () => !draftEditsHeld() && useDrafts.getState().drafts[draftKey]?.sending !== true;

  useEffect(() => registerSignatureFocus(draftKey, () => {
    const view = viewRef.current;
    if (!view) return;
    // from the text's last line: the signature's first
    view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc)));
    view.focus();
  }), [draftKey]);
  // gone (none picked, the draft closed): the format bar acts on the text again
  useEffect(() => () => setFormatTarget(draftKey, null), [draftKey]);

  return (
    <div data-testid="compose-signature">
      <RichField
        editorKey={editorKey}
        doc={() => parseHtml(sig.html)}
        onChange={() => {
          const view = viewRef.current;
          if (!view) return;
          const { html } = serialize(view.state.doc);
          const text = signatureText(view.state.doc);
          // one the draft couldn't keep (too long, too many pictures) is said here and not written: the draft's saves
          // never stop over it (Codex code review 7, Astra review)
          const problem = !draftSignatureSchema.safeParse({ id: sig.id, html, text }).success
            ? signatureImages(html).length > SIGNATURE_IMAGES_PER ? t("signatures.picture.tooMany", { max: SIGNATURE_IMAGES_PER }) : t("compose.signature.tooLong")
            : null;
          setProblem(problem);
          if (problem) return;
          // the first change makes it this message's own copy (Settings' edits no longer reach it); a picture taken out
          // lets go of the file a send made of it (Gemini review: unseen, it would hold From)
          const named = signatureImages(html);
          const files = useDrafts.getState().drafts[draftKey]?.attachments ?? [];
          const kept = files.filter((a) => { const h = signatureImageHash(a.contentId ?? ""); return h === null || named.includes(h); });
          editDraft(draftKey, { signature: { id: sig.id, html, text }, ...(kept.length !== files.length ? { attachments: kept } : {}) });
        }}
        viewRef={viewRef}
        label={t("compose.signature")}
        placeholder={t("compose.signature")}
        testId="compose-signature-body"
        className="rt-body type-body outline-none"
        editable={canMutate}
        images={{
          url: (cid) => {
            const hash = signatureImageHash(cid);
            return hash ? signatureImageUrl(hash) : null;
          },
          // a paste brings only this signature's own pictures (a draft's images are its text's)
          known: (cid) => signatureImageHash(cid) !== null,
          // kept for the session (signatureImageUrl): never revoked with a view
          release: () => {},
        }}
        leave={(direction) => {
          if (direction !== "up") return false;
          controllerFor(draftKey)?.focus("last");
          return true;
        }}
        onFocus={() => setFormatTarget(draftKey, editorKey)}
        onBlur={(e) => {
          // into the format bar or one of its popovers: still this editor's
          const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
          if (to?.closest("[data-testid=format-bar], [data-slot=popover-content], [data-slot=dropdown-menu-content], [data-testid=compose-link]")) return;
          setFormatTarget(draftKey, null);
        }}
      />
      {problem && <p role="alert" className="mt-1 text-xs text-destructive-ink" data-testid="compose-signature-too-long">{problem}</p>}
    </div>
  );
}

/** The Signature menu's items: the signatures (the current one checked), none, Use saved version, Edit signatures…. */
function SignatureMenuItems({ d }: { d: LocalDraft }) {
  const sig = useDraftSignature(d);
  const list = useSignatures((s) => s.list) ?? [];
  const value = sig?.id ?? "none";
  const choose = (id: string) => {
    editDraft(d.key, chooseSignature(d, id === "none" ? null : id, getApp().accounts, list));
    if (id !== "none") signaturePicked(d, id);
  };
  const saved = sig?.edited && sig.id !== null && list.some((s) => s.id === sig.id);
  return (
    <DropdownMenuContent align="start" className="min-w-52" data-testid="compose-signature-options">
      {(list.length > 0 || sig) && (
        <DropdownMenuRadioGroup value={value} onValueChange={(v) => choose(String(v))}>
          {list.map((s) => (
            <DropdownMenuRadioItem key={s.id} value={s.id} closeOnClick data-testid="compose-signature-option">
              <span className={cn("truncate", !s.name && "text-muted-foreground")}>{s.name || t("signatures.untitled")}</span>
            </DropdownMenuRadioItem>
          ))}
          <DropdownMenuRadioItem value="none" closeOnClick data-testid="compose-signature-none">
            {t("compose.signature.none")}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      )}
      {(list.length > 0 || sig) && <DropdownMenuSeparator />}
      {saved && (
        <DropdownMenuItem onClick={() => choose(sig.id!)} data-testid="compose-signature-saved">
          {t("compose.signature.saved")}
        </DropdownMenuItem>
      )}
      {list.length > 0 ? (
        <DropdownMenuItem onClick={() => openSettings("signatures")} data-testid="compose-signature-edit">
          {t("compose.signature.editAll")}
        </DropdownMenuItem>
      ) : (
        <DropdownMenuItem
          onClick={() => {
            // made for this message: a choice it had (none, or one since deleted) gives way to its From's, never words
            // edited here (Codex code review 1)
            if (d.signature && d.signature.html === undefined) editDraft(d.key, { signature: null });
            startSignatureFrom(d);
            openSettings("signatures");
          }}
          data-testid="compose-signature-create"
        >
          {t("compose.signature.create")}
        </DropdownMenuItem>
      )}
    </DropdownMenuContent>
  );
}

/**
 * The action row's Signature button. A narrow foot hides it (it would take the row to two lines, plan 162): the
 * signature's own chevron (SignatureChooser) is there then.
 */
export function SignatureMenu({ d, className }: { d: LocalDraft; className?: string }) {
  const label = t("compose.signature");
  // with no signature shown there's no chooser on it: while there are some to pick, this one stays at any width (Codex
  // code review 10); with none made yet, Settings is where one starts
  const shown = useDraftSignature(d) !== null;
  const some = useSignatures((s) => (s.list?.length ?? 0) > 0);
  const hide = shown || !some ? className : undefined;
  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger
          render={
            <DropdownMenuTrigger
              render={<Button type="button" variant="ghost" size="icon-sm" aria-label={label} disabled={d.sending} data-testid="compose-signature-menu" className={cn("text-muted-foreground hover:text-foreground aria-expanded:bg-accent aria-expanded:text-accent-foreground [&_svg]:[--icon-line:var(--icon-line-toolbar)]", hide)} />}
            />
          }
        >
          <SignatureIcon />
        </TooltipTrigger>
        <TooltipContent>{label}</TooltipContent>
      </Tooltip>
      <SignatureMenuItems d={d} />
    </DropdownMenu>
  );
}

/** On the signature itself: its name and a chevron, shown on hover or keyboard focus, the same menu. */
function SignatureChooser({ d, name }: { d: LocalDraft; name: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={d.sending}
            aria-label={`${t("compose.signature")}: ${name}`}
            data-testid="compose-signature-chooser"
            className="absolute top-0 right-2 text-muted-foreground opacity-0 group-hover/sig:opacity-100 hover:text-foreground focus-reveal:opacity-100 aria-expanded:opacity-100 [&_svg]:size-[1.15em]"
          />
        }
      >
        <span className="max-w-32 truncate">{name}</span>
        <ChevronDown aria-hidden />
      </DropdownMenuTrigger>
      <SignatureMenuItems d={d} />
    </DropdownMenu>
  );
}
