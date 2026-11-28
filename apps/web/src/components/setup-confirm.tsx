import { t } from "@terno/i18n";
import { useEffect } from "react";
import { checkPurchase } from "~/lib/pro-account";
import { useApp } from "~/state/app";
import { ProConfirm, ProPending } from "./pro-confirm";
import { TernoAiReady } from "./terno-ai-ready";

/**
 * Plan 298: the setup's last step where Get Pro was pressed. The checkout still open (asked again when the window comes
 * back), then the owner's code once it's paid, then Terno AI's yes once Pro starts. "Finish later" leaves it to Settings →
 * My Account, which shows the same.
 */
export function SetupConfirm() {
  const state = useApp((s) => s.plan);
  const owner = useApp((s) => s.owner?.email ?? null);
  const claim = state.purchase?.claim;
  useEffect(() => {
    if (claim === "pending") void checkPurchase();
  }, [claim]);

  let body: React.ReactNode;
  if (state.plan.tier === "pro")
    body = state.purchase?.aiConsent ? (
      <p className="py-3 text-sm" data-testid="setup-pro-on">
        {t("pro.setup.on")}
      </p>
    ) : (
      <TernoAiReady />
    );
  else if (claim === "paid" && owner) body = <ProConfirm reason="paid" email={owner} />;
  else body = <ProPending />;
  return (
    <div className="hairline-divide" data-testid="setup-confirm">
      {body}
    </div>
  );
}
