import { startupErrorCause, type DesktopUsage } from "./desktop-usage.js";
import type { DesktopUpdateController } from "./update-controller.js";
import { desktopUpdateAutoInstallOnAppQuit } from "./update-state-machine.js";
import { followDesktopUpdateUsage } from "./update-usage.js";

export interface DesktopUsageFollow {
  readonly updateController: DesktopUpdateController;
  startupError(cause: string): void;
  trayItem(item: "open" | "settings" | "start-at-login" | "quit"): void;
  settled(): Promise<void>;
  close(): Promise<void>;
}

export function followDesktopUsage(
  usage: Pick<DesktopUsage, "record" | "expectUpdate" | "settled" | "close"> &
    Partial<Pick<DesktopUsage, "forgetUpdate">>,
  updateController: DesktopUpdateController,
  platform: NodeJS.Platform = process.platform,
): DesktopUsageFollow {
  const forgetClick = (): void => usage.forgetUpdate?.();
  if (updateController.lastInstallDeclined === true) forgetClick();
  const updates = followDesktopUpdateUsage({
    controller: updateController,
    record: (event) => usage.record(event),
    expectUpdate: (toVersion, how) => usage.expectUpdate(toVersion, how),
    storeClick: {
      remember: () => usage.expectUpdate(undefined, "restart-button"),
      forget: forgetClick,
    },
    installsOnQuit: desktopUpdateAutoInstallOnAppQuit(platform),
  });
  return {
    updateController: updates.controller,
    startupError: (cause) =>
      usage.record({
        name: "startup_error_shown",
        properties: { cause: startupErrorCause(cause) },
      }),
    trayItem: (item) => usage.record({ name: "tray_item_used", properties: { item } }),
    settled: () => usage.settled(),
    close: async () => {
      updates.dispose();
      await usage.settled();
      usage.close();
    },
  };
}
