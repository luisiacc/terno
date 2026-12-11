import { asSent, type SentSignature } from "@terno/client/send-draft";
import type { ResolvedSignature } from "@terno/client/signature-choice";
import { inertDom } from "@terno/richtext/inert-dom";
import { schemaHtml } from "@terno/richtext/parse";

/** the desktop's schema, read without a browser */
const readSchema = (html: string): string => schemaHtml(html, inertDom);

/**
 * A draft's signature as the phone sends, counts and previews it: its HTML read through the editor's schema, as the
 * desktop sends it (Astra's code review of plan 385 §5, 2).
 */
export const sentSignature = (sig: ResolvedSignature | null): SentSignature | null => asSent(sig, readSchema);
