// Plan 531: the notes of the event card, opened: the field, and the links in what it says.
import { t } from "@terno/i18n";
import { Textarea } from "@terno/ui/components/textarea";
import { useState } from "react";
import { DocumentLinks } from "./event-actions";

export function NotesFields({ notes, writable, onChange, finish }: { notes: string; writable: boolean; onChange: (notes: string) => void; finish: () => void }) {
  // the links are those from before the typing, until it's left: a half-typed address is none
  const [before, setBefore] = useState<string | null>(null);
  return <>
    <Textarea readOnly={!writable} autoFocus aria-label={t("calendar.field.notes")} value={notes} rows={3} data-testid="calendar-notes"
      onChange={(e) => {
        if (before === null) setBefore(notes);
        onChange(e.target.value);
      }}
      onBlur={() => {
        setBefore(null);
        finish();
      }} />
    <DocumentLinks notes={before ?? notes} />
  </>;
}
