import { t } from "@terno/i18n";
import { Button } from "@terno/ui/components/button";
import { useState } from "react";
import { richT } from "~/lib/i18n";
import { consentToTernoAi } from "~/lib/pro-account";

const strong = (chunk: React.ReactNode) => <strong className="font-medium text-foreground">{chunk}</strong>;

/**
 * Plan 298 revision 7: Pro has started, and Terno AI waits for the user's yes. What each feature sends and to whom
 * (plan 168's routing, as the setup's "How your data is handled" says it), then Use Terno AI. Nothing goes to the relay
 * before it.
 */
export function TernoAiReady() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const use = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    const why = await consentToTernoAi(true);
    setBusy(false);
    setError(why);
  };
  return (
    <div className="py-3" data-testid="terno-ai-ready">
      <p className="text-sm font-medium">{t("pro.ai.title")}</p>
      <p className="mt-0.5 text-xs text-muted-foreground">{t("pro.ai.body")}</p>
      <ul className="mt-2 grid gap-1 text-xs text-muted-foreground">
        <li>{richT("firstRun.pro.data.openai", { b: strong })}</li>
        <li>{richT("firstRun.pro.data.anthropic", { b: strong })}</li>
        <li>{richT("firstRun.pro.data.typesafe", { b: strong })}</li>
      </ul>
      <p className="mt-2 text-xs text-muted-foreground">{t("firstRun.pro.data.relay")}</p>
      <p className="mt-1 text-xs text-muted-foreground">{t("firstRun.pro.data.local")}</p>
      <Button size="sm" className="mt-2.5" loading={busy} onClick={() => void use()} data-testid="terno-ai-use">
        {t("pro.ai.use")}
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive-ink">
          {error}
        </p>
      )}
    </div>
  );
}
