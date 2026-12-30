import type { PendingAppUpdateHow } from "@enduragent/core";
import type { DesktopUpdateController, DesktopUpdateState } from "./update-controller.js";

export type DesktopUpdateUsageEvent =
  | {
      readonly name: "update_check_finished";
      readonly properties: {
        readonly trigger: "auto" | "manual";
        readonly result: "current" | "available" | "failed";
      };
    }
  | { readonly name: "update_downloaded"; readonly properties: { readonly to_version: string } }
  | {
      readonly name: "update_failed";
      readonly properties: {
        readonly stage: "check" | "download";
        readonly outcome: "failed" | "restart-required";
      };
    };

type CheckResult = Extract<
  DesktopUpdateUsageEvent,
  { name: "update_check_finished" }
>["properties"]["result"];

function checkResult(after: DesktopUpdateState): CheckResult | undefined {
  switch (after.status) {
    case "current":
      return "current";
    case "downloading":
    case "preparing":
    case "downloaded":
      return "available";
    case "failed":
    case "restart-required":
      return "failed";
    default:
      return undefined;
  }
}

export function followDesktopUpdateUsage(input: {
  readonly controller: DesktopUpdateController;
  readonly record: (event: DesktopUpdateUsageEvent) => void;
  readonly expectUpdate: (toVersion: string, how: PendingAppUpdateHow) => void;
  readonly installsOnQuit: boolean;
}): { readonly controller: DesktopUpdateController; dispose(): void } {
  let before = input.controller.state();
  let manual = false;
  const observe = (after: DesktopUpdateState): void => {
    const previous = before;
    before = after;
    if (after.status === previous.status) return;
    if (previous.status === "checking") {
      const result = checkResult(after);
      if (result !== undefined) {
        input.record({
          name: "update_check_finished",
          properties: { trigger: manual ? "manual" : "auto", result },
        });
      }
      manual = false;
    }
    if (
      (after.status === "failed" || after.status === "restart-required") &&
      after.stage !== "install"
    ) {
      input.record({
        name: "update_failed",
        properties: { stage: after.stage, outcome: after.status },
      });
    }
    if (after.status === "downloaded" && after.version !== undefined) {
      input.record({ name: "update_downloaded", properties: { to_version: after.version } });
      if (input.installsOnQuit) input.expectUpdate(after.version, "on-quit");
    }
    if (after.status === "installing" && after.version !== undefined) {
      input.expectUpdate(after.version, "restart-button");
    }
  };
  const unsubscribe = input.controller.subscribe(observe);
  return {
    controller: {
      ...input.controller,
      async check() {
        manual = true;
        try {
          return await input.controller.check();
        } finally {
          manual = false;
        }
      },
    },
    dispose: unsubscribe,
  };
}
