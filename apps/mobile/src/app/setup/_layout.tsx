import { useNavigation } from "expo-router";
import { useMemo } from "react";
import { PREVIEW_WAY } from "../../lib/onboarding";
import { closeOnce, OnboardingFlowProvider, type OnboardingFlow } from "../../ui/onboarding-flow";
import { OnboardingStack } from "../../ui/onboarding-stack";

/**
 * Settings → Show Setup Again (plan 400): Welcome's steps from the intro's first page, over the app, as a preview. Nothing
 * is noted in this phone's record, so the real Welcome is as it was; Close (or a sign-in made in it) takes the whole
 * preview away, back to Settings.
 */
export default function SetupPreview() {
  // the layout's own screen in the root stack: going back from it closes the preview, from whichever step
  const navigation = useNavigation();
  const flow = useMemo<OnboardingFlow>(() => ({ way: PREVIEW_WAY, note: () => {}, close: closeOnce(navigation) }), [navigation]);
  return (
    <OnboardingFlowProvider value={flow}>
      <OnboardingStack close={flow.close ?? undefined} />
    </OnboardingFlowProvider>
  );
}
