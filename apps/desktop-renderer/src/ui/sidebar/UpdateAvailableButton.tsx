import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { useEnduragentStore } from "../../state/store";
import { updateClickAction } from "../../update/controller";
import { recordRestartPress } from "../../update/restart-press";
import { sidebarUpdateCopy } from "../../update/update-copy";

interface UpdateAvailableButtonProps {
  readonly locked: boolean;
}

export function UpdateAvailableButton({ locked }: UpdateAvailableButtonProps): ReactElement {
  const { say } = usePhrasebook();
  const update = useEnduragentStore((state) => state.settings.update);
  const updatePort = useEnduragentStore((state) => state.settingsPorts?.update ?? null);
  const { status } = update.state;
  const restarting =
    update.pendingAction === "restarting" || status === "asking-restart" || status === "installing";
  const copy = sidebarUpdateCopy(update, restarting, say);
  const downloads = copy?.button === "download";
  const off =
    locked ||
    update.pendingAction !== "none" ||
    updatePort === null ||
    updateClickAction(update.state) === null;

  return (
    <>
      {copy === null ? null : (
        <Button
          data-usage={downloads ? "sidebar.update.download" : "sidebar.update.restart"}
          type="button"
          variant="outline"
          size="default"
          className="update-button h-auto min-h-ctl w-full justify-center bg-surface py-1 font-medium text-balance whitespace-normal text-ink hover:bg-surface-2"
          aria-label={copy.label}
          aria-busy={restarting && !downloads ? "true" : undefined}
          disabled={off}
          onClick={() => {
            recordRestartPress(update.state, "sidebar");
            updatePort?.activate();
          }}
        >
          {copy.text}
        </Button>
      )}
      <span
        className="update-announcement sr-only"
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {copy?.announcement ?? ""}
      </span>
    </>
  );
}
