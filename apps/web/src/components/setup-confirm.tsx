import { t } from "@terno/i18n";
import { useEffect } from "react";
import { checkPurchase } from "~/lib/pro-account";
import { useApp } from "~/state/app";
import { ProPending, ProStarting } from "./pro-confirm";
import { TernoAiReady } from "./terno-ai-ready";

/**
 * Plan 298: the setup's last step where Get Pro was pressed. The checkout still open (asked again when the window comes
 * back), then Pro starting by itself once it's paid, with Terno AI on (plan 344). "Finish later" leaves it to Settings →
 * My Account, which shows the same.
 */
export function SetupConfirm() {
  const state = useApp((s) => s.plan);
  const owner = useApp((s) => s.owner?.email ?? null);
  const demo = useApp((s) => s.demo);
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
  // plan 344: paid: it starts by itself (no code)
  else if (claim === "paid") body = <ProStarting needsAccount={!owner && !(state.offer.standIn && demo)} />;
  else body = <ProPending />;
  return (
    <div className="hairline-divide" data-testid="setup-confirm">
      {body}
    </div>
  );
}
