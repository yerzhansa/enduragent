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
  | { readonly name: "update_downloaded"; readonly properties: { readonly to_version?: string } }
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

const CHECK_RUNS: readonly DesktopUpdateState["status"][] = ["checking", "store-managed"];
const NO_DOWNLOAD_ENDS: readonly DesktopUpdateState["status"][] = [
  ...CHECK_RUNS,
  "asking-restart",
  "installing",
];

function checkResult(after: DesktopUpdateState): CheckResult | undefined {
  switch (after.status) {
    case "current":
      return "current";
    case "available":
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

function storeDownloadFailed(previous: DesktopUpdateState, after: DesktopUpdateState): boolean {
  if (after.status !== "available") return false;
  if (previous.status === "downloading" && previous.afterClick !== true) return true;
  return (
    (previous.status === "downloading" || previous.status === "asking-permission") &&
    after.notice === "download-failed"
  );
}

export function followDesktopUpdateUsage(input: {
  readonly controller: DesktopUpdateController;
  readonly record: (event: DesktopUpdateUsageEvent) => void;
  readonly expectUpdate: (toVersion: string, how: PendingAppUpdateHow) => void;
  readonly storeClick?: { readonly remember: () => void; readonly forget: () => void };
  readonly installsOnQuit: boolean;
}): { readonly controller: DesktopUpdateController; dispose(): void } {
  let before = input.controller.state();
  let manual = false;
  const observe = (after: DesktopUpdateState): void => {
    const previous = before;
    before = after;
    if (after.status === previous.status) return;
    if (CHECK_RUNS.includes(previous.status)) {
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
    if (storeDownloadFailed(previous, after)) {
      input.record({ name: "update_failed", properties: { stage: "download", outcome: "failed" } });
    }
    if (after.status === "downloaded" && !NO_DOWNLOAD_ENDS.includes(previous.status)) {
      input.record({
        name: "update_downloaded",
        properties: after.version === undefined ? {} : { to_version: after.version },
      });
      if (input.installsOnQuit && after.version !== undefined) {
        input.expectUpdate(after.version, "on-quit");
      }
    }
    if (after.status === "installing") {
      if (after.version === undefined) input.storeClick?.remember();
      else input.expectUpdate(after.version, "restart-button");
    }
    if (previous.status === "installing") input.storeClick?.forget();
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
