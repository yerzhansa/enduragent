import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { setupUsageNoticeVisible } from "../../state/usage-slice";
import { useEnduragentStore } from "../../state/store";
import {
  SETUP_USAGE_COPY,
  setupUsageManaged,
  setupUsageOffNoCheckIn,
  USAGE_LINK_CLASS,
  USAGE_PRIVACY_HREF,
} from "./copy";

const SEPARATOR = " · ";

export function SetupUsageNotice(): ReactElement | null {
  const { say } = usePhrasebook();
  const visible = useEnduragentStore(setupUsageNoticeVisible);
  const view = useEnduragentStore((state) => state.usage.view);
  const busy = useEnduragentStore((state) => state.usage.busy);
  const actions = useEnduragentStore((state) => state.usageActions);
  if (!visible || view === null) return null;
  const details = (
    <a
      className={USAGE_LINK_CLASS}
      href={USAGE_PRIVACY_HREF}
      target="_blank"
      rel="noopener noreferrer"
    >
      {say(SETUP_USAGE_COPY.details)}
    </a>
  );
  const state = view.lock !== null ? "managed" : view.sharing ? "on" : "off";
  return (
    <p
      className="mt-7 mb-0 max-w-160 text-xs leading-normal text-ink-2"
      data-usage-notice="setup"
      data-state={state}
      role="status"
      aria-live="polite"
    >
      {view.lock !== null ? (
        <>
          {say(setupUsageManaged(view.lock.variable))} {details}
        </>
      ) : view.sharing ? (
        <>
          {say(SETUP_USAGE_COPY.notice)} {details}
          {SEPARATOR}
          <button
            type="button"
            className={USAGE_LINK_CLASS}
            disabled={busy || actions === null}
            onClick={() => actions?.setSetupSharing(false)}
          >
            {say(SETUP_USAGE_COPY.turnOff)}
          </button>
          {SEPARATOR}
          {say(SETUP_USAGE_COPY.later)}
        </>
      ) : (
        <>
          {say(
            view.checkInOffBy === null
              ? SETUP_USAGE_COPY.off
              : setupUsageOffNoCheckIn(view.checkInOffBy),
          )}{" "}
          <button
            type="button"
            className={USAGE_LINK_CLASS}
            disabled={busy || actions === null}
            onClick={() => actions?.setSetupSharing(true)}
          >
            {say(SETUP_USAGE_COPY.turnOn)}
          </button>
        </>
      )}
    </p>
  );
}
