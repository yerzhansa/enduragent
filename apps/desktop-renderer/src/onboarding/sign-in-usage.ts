import type { UsageEventSignInService } from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";
import type { RendererUsageEvent } from "../usage-events/types";
import type { OnboardingBridge } from "./bridge";
import { intervalsMutationError } from "./intervals-sign-in";

export type SignInResult = Extract<
  RendererUsageEvent,
  { readonly name: "sign_in_finished" }
>["properties"]["result"];

export function signInFinished(service: UsageEventSignInService, result: SignInResult): void {
  recordUsage({ name: "sign_in_finished", properties: { service, result } });
}

async function reportEnd<Result>(
  service: UsageEventSignInService,
  signIn: Promise<Result>,
  endOf: (result: Result) => SignInResult,
): Promise<Result> {
  try {
    const result = await signIn;
    signInFinished(service, endOf(result));
    return result;
  } catch (error) {
    signInFinished(service, "failed");
    throw error;
  }
}

export function signInWithIntervals(bridge: OnboardingBridge) {
  return reportEnd("intervals", bridge.signInWithIntervals(), (result) => {
    if (result.outcome === "refused" && result.reason === "sign-in-cancelled") return "canceled";
    return intervalsMutationError(result) === null ? "connected" : "failed";
  });
}

export function chatGptLogin(
  bridge: OnboardingBridge,
  input: Parameters<OnboardingBridge["chatGptLogin"]>[0],
) {
  return reportEnd("chatgpt", bridge.chatGptLogin(input), (result) => {
    if (result.status === "refused" && result.reason === "cancelled") return "canceled";
    return result.status === "stored" ? "connected" : "failed";
  });
}
