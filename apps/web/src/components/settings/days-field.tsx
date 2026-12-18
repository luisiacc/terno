import { NumberField } from "@terno/ui/components/number-field";
import { t } from "@terno/i18n";
import { useFieldEdit, type FieldEdit } from "./field-edits";
import { parseSyncWindow, SYNC_WINDOW_MAX, SYNC_WINDOW_MIN } from "~/lib/settings-values";

/**
 * A number of days, saved when it is valid (Enter or leaving the field);
 * anything else stays as typed with the reason, announced. A change of the
 * stored value shows in place (the same element: keyboard focus stays).
 */
export function DaysField({
  value,
  onSave,
  a11y,
  testId,
  placeholder,
  allowEmpty,
  memory,
}: {
  value: number | null;
  /** null: emptied (only with allowEmpty) */
  onSave: (days: number | null) => Promise<void>;
  a11y: { id: string; "aria-describedby"?: string };
  testId?: string;
  placeholder?: string;
  allowEmpty?: boolean;
  memory?: FieldEdit<number | null>;
}) {
  const errorId = `${a11y.id}-days-error`;
  const { value: draft, editing, error, unparsed, change, commit: save } = useFieldEdit(value, onSave, memory);
  const commit = (days: number | string | null) => {
    if (allowEmpty && days === null) return save(null);
    const r = parseSyncWindow(days === null ? "" : String(days));
    return "error" in r ? save(typeof days === "string" ? draft : days, r.error, typeof days === "string" ? days : undefined) : save(r.days);
  };
  return (
    <span className="flex flex-col items-end gap-1">
      <span className="flex items-center gap-2 text-sm text-muted-foreground">
        {/* a typed value out of range stays, with the reason (no clamping); the steppers stay within it */}
        <NumberField
          id={a11y.id}
          min={SYNC_WINDOW_MIN}
          max={SYNC_WINDOW_MAX}
          allowOutOfRange
          format={{ useGrouping: false }}
          className="h-7 w-28"
          data-testid={testId}
          value={draft}
          placeholder={placeholder}
          aria-invalid={error ? true : undefined}
          aria-describedby={[a11y["aria-describedby"], error ? errorId : null].filter(Boolean).join(" ") || undefined}
          onValueChange={(next, details) => {
            // Base UI holds typed digits until blur, even after another window changes a pristine field.
            if (editing || details.reason !== "input-blur") change(next);
          }}
          onValueCommitted={(days, details) => {
            if (editing || details.reason !== "input-blur" || days === draft) void commit(days);
          }}
          // Enter saves too, read as leaving the field reads it (the locale's rules), the field keeping focus
          commitOnEnter
          // text that isn't a number at all: it stays, with the same reason
          initialUnparsed={unparsed}
          onUnparsed={(text) => void commit(text)}
        />
        {t("settings.days")}
      </span>
      {error && (
        <span id={errorId} role="alert" className="text-xs text-destructive-ink" data-testid={testId ? `${testId}-error` : undefined}>
          {error}
        </span>
      )}
    </span>
  );
}
