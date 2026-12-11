import { useState } from "react";
import { onboardingRecord } from "../../host/onboarding-record";
import { onboardingStart, thisLaunch } from "../../lib/onboarding";
import { AddYourMail, IntroPager } from "../../ui/onboarding";

/**
 * Welcome's first screen (plan 386): the intro's two pages the first time; Add your mail as the root, with nothing behind
 * it, once the intro was seen, or when the person has been past Welcome before (they left the sample mail, removed their
 * last account, or kept sample mail from before the record). Decided once, as it opens.
 */
export default function Welcome() {
  const [start] = useState(() => onboardingStart({ introSeen: onboardingRecord.read().introSeen, mailShownThisLaunch: thisLaunch.mailShown(), sampleKept: onboardingRecord.sampleKept() }));
  return start === "intro" ? <IntroPager /> : <AddYourMail />;
}
