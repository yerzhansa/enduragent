import { usePhrasebook } from "@enduragent/i18n/react";
import { useCallback, useLayoutEffect, useRef, type ReactElement, type RefObject } from "react";
import { useEnduragentStore } from "../../state/store";
import { updateClickAction } from "../../update/controller";
import { recordRestartPress } from "../../update/restart-press";
import { sidebarUpdateCopy } from "../../update/update-copy";
import { landFocus } from "../focus-landing";
import { KeepFocusButton } from "../kit-next/keep-focus";

interface UpdateAvailableButtonProps {
  readonly locked: boolean;
  readonly activePage: RefObject<HTMLButtonElement | null>;
}

function useFocusWhenGone(
  visible: boolean,
  next: RefObject<HTMLButtonElement | null>,
): (button: HTMLButtonElement) => () => void {
  const leftWithFocus = useRef(false);
  useLayoutEffect(() => {
    if (visible || !leftWithFocus.current) return;
    leftWithFocus.current = false;
    landFocus(next.current);
  }, [visible, next]);
  return useCallback((button: HTMLButtonElement) => {
    return () => {
      leftWithFocus.current = document.activeElement === button;
    };
  }, []);
}

export function UpdateAvailableButton({
  locked,
  activePage,
}: UpdateAvailableButtonProps): ReactElement {
  const { say } = usePhrasebook();
  const update = useEnduragentStore((state) => state.settings.update);
  const updatePort = useEnduragentStore((state) => state.settingsPorts?.update ?? null);
  const { status } = update.state;
  const restarting =
    update.pendingAction === "restarting" || status === "asking-restart" || status === "installing";
  const copy = sidebarUpdateCopy(update, restarting, say);
  const button = useFocusWhenGone(copy !== null, activePage);
  const downloads = copy?.button === "download";
  const off =
    locked ||
    update.pendingAction !== "none" ||
    updatePort === null ||
    updateClickAction(update.state) === null;

  return (
    <>
      {copy === null ? null : (
        <KeepFocusButton
          ref={button}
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
        </KeepFocusButton>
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
