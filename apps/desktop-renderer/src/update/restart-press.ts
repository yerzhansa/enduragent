import type { UsageEventProperties } from "@enduragent/coach-contract";
import { recordUsage } from "../usage-events/record";
import type { DesktopUpdateState } from "./controller";

export function recordRestartPress(
  state: DesktopUpdateState,
  placement: UsageEventProperties<"update_restart_pressed">["placement"],
): void {
  if (state.status !== "downloaded") return;
  const { version } = state;
  recordUsage({
    name: "update_restart_pressed",
    properties: version === undefined ? { placement } : { placement, to_version: version },
  });
}
