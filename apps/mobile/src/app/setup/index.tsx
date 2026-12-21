import { aiHidden } from "@terno/client/ai-offer";
import { Redirect } from "expo-router";
import { useBoot } from "../../lib/boot";
import { IntroPager } from "../../ui/onboarding";

/**
 * Show Setup Again's first step (plan 400): the intro's pages, always, whatever Welcome would open on. Plan 505: they show
 * What matters, Ask and Pro, so with AI hidden a link here opens Settings.
 */
export default function SetupIntro() {
  const boot = useBoot();
  return boot && aiHidden(boot) ? <Redirect href="/settings" /> : <IntroPager />;
}
