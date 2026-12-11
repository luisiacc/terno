import { OnboardingStack } from "../../ui/onboarding-stack";

/** Plan 386: Welcome's steps, inside the root's protected slot, so every step leaves with it once an account (or the sample mail) is there */
export default function WelcomeStack() {
  return <OnboardingStack />;
}
