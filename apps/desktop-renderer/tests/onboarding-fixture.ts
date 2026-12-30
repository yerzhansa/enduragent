import type { OnboardingSurfaceState } from "../src/onboarding/controller";
import { CLOSED_ONBOARDING } from "../src/state/onboarding-slice";

export const READY_ONBOARDING: OnboardingSurfaceState = Object.freeze({
  ...CLOSED_ONBOARDING,
  initialized: true,
  loading: false,
  hasSuccessfulLoad: true,
  readiness: Object.freeze({ provider: true, trainingData: true }),
});
