import type { UsageEventSignInService } from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";
import type { RendererUsageEvent } from "../usage-events/types";

export type SignInResult = Extract<
  RendererUsageEvent,
  { readonly name: "sign_in_finished" }
>["properties"]["result"];

export function signInFinished(service: UsageEventSignInService, result: SignInResult): void {
  recordUsage({ name: "sign_in_finished", properties: { service, result } });
}
