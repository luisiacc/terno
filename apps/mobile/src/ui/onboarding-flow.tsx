import { createContext, useContext, type ReactNode } from "react";
import { onboardingRecord } from "../host/onboarding-record";
import { WELCOME_WAY, type OnboardingRecord, type OnboardingWay } from "../lib/onboarding";

/**
 * Which onboarding the steps are in (plan 400): Welcome's, which notes this phone's record, or Settings' Show Setup Again,
 * a preview that notes nothing and can be closed from every step. Welcome is the default, so its stack provides nothing.
 */
export interface OnboardingFlow {
  way: OnboardingWay;
  note(change: Partial<OnboardingRecord>): void;
  /** the preview's Close (and where a sign-in made in it ends); Welcome has none */
  close: (() => void) | null;
}

const WELCOME: OnboardingFlow = { way: WELCOME_WAY, note: (change) => onboardingRecord.note(change), close: null };

const Flow = createContext<OnboardingFlow>(WELCOME);

export function OnboardingFlowProvider({ value, children }: { value: OnboardingFlow; children: ReactNode }) {
  return <Flow.Provider value={value}>{children}</Flow.Provider>;
}

export const useOnboardingFlow = (): OnboardingFlow => useContext(Flow);
