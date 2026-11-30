import type {
  PlanChangeApplyRpcParams,
  PlanChangePreviewRpcParams,
} from "@enduragent/coach-contract";
import type { CoachClientCallOptions } from "@enduragent/coach-client";
import type { DesktopCoachClientProvider } from "../coach-client";

export async function previewPlanChange(
  clients: DesktopCoachClientProvider,
  input: PlanChangePreviewRpcParams,
  options?: CoachClientCallOptions<"plan_change.preview">,
) {
  const client = await clients.getClient();
  if (options === undefined) return client.call("plan_change.preview", input);
  return client.call("plan_change.preview", input, options);
}

export async function applyPlanChange(
  clients: DesktopCoachClientProvider,
  input: PlanChangeApplyRpcParams,
) {
  return (await clients.getClient()).call("plan_change.apply", input);
}
