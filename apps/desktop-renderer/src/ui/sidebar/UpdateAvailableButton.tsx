import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { useEnduragentStore } from "../../state/store";
import { recordRestartPress } from "../../update/restart-press";

interface UpdateAvailableButtonProps {
  readonly locked: boolean;
}

export function UpdateAvailableButton({ locked }: UpdateAvailableButtonProps): ReactElement {
  const { say } = usePhrasebook();
  const update = useEnduragentStore((state) => state.settings.update);
  const updatePort = useEnduragentStore((state) => state.settingsPorts?.update ?? null);
  const visible = update.state.status === "downloaded" || update.state.status === "installing";
  const restarting = update.pendingAction === "restarting" || update.state.status === "installing";
  const version = visible ? update.state.version : null;
  const spoken =
    version === null
      ? ""
      : restarting
        ? say("sidebar.update.restartingVersion", { version })
        : say("sidebar.update.installVersion", { version });

  return (
    <>
      {visible ? (
        <Button
          data-usage="sidebar.update.restart"
          type="button"
          variant="outline"
          size="default"
          className="update-button h-auto min-h-ctl w-full justify-center bg-surface py-1 font-medium text-balance whitespace-normal text-ink hover:bg-surface-2"
          aria-label={spoken}
          aria-busy={restarting ? "true" : undefined}
          disabled={locked || restarting || update.pendingAction !== "none" || updatePort === null}
          onClick={() => {
            recordRestartPress(update.state, "sidebar");
            updatePort?.activate();
          }}
        >
          {restarting
            ? say("sidebar.update.restarting")
            : say("settings.application.restartAction")}
        </Button>
      ) : null}
      <span
        className="update-announcement sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {spoken}
      </span>
    </>
  );
}
