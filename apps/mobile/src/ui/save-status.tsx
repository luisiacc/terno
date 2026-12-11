import type { SaveStatus } from "@terno/client/autosaved-list";
import { t } from "@terno/i18n";
import { Row } from "./grouped";

/**
 * Plan 382: an autosaved editor's state under its fields: Saving… and Saved quietly; a failed save with Retry; a change
 * made elsewhere meanwhile with Keep Mine and Load Theirs (the shared list's own words).
 */
export function SaveStatusRows({ status, conflict, retry, keepMine, loadTheirs }: { status: SaveStatus | undefined; conflict: string; retry: () => void; keepMine: () => void; loadTheirs: () => void }) {
  if (status === "saving") return <Row first label={t("snippets.status.saving")} />;
  if (status === "saved") return <Row first label={t("snippets.status.saved")} />;
  if (status === "failed") {
    return (
      <>
        <Row first label={t("snippets.status.failed")} tone="danger" />
        <Row first={false} label={t("snippets.retry")} tone="accent" onPress={retry} />
      </>
    );
  }
  if (status === "conflict") {
    return (
      <>
        <Row first label={conflict} tone="danger" />
        <Row first={false} label={t("snippets.keepMine")} tone="accent" onPress={keepMine} />
        <Row first={false} label={t("snippets.loadTheirs")} tone="accent" onPress={loadTheirs} />
      </>
    );
  }
  return null;
}
